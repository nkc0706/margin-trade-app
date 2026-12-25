import type { ExitView, TradeView } from './calc.ts'
import { groupBy } from './calc.ts'
import { addDays, jstDate, jstMonth } from './dates.ts'
import { average, D, divide, sum } from './numbers.ts'
import type { JstDate, JstDateTime, Side } from './types.ts'
import { SIDE_LABEL } from './types.ts'

/*
 * 集計の基準（画面の「集計の定義」と一致させること）
 *  - 実現損益・ドローダウン … 決済1回ごとに、決済日の期間へ計上（建玉中の部分決済も含む）
 *  - 勝率・平均利益/損失・平均実現R・PF・ルール遵守率 … 全決済が完了した取引を1件として、完了日の期間へ計上
 *  - 総取引数・平均予定RR … エントリー日の期間へ計上
 * 部分決済を何回しても取引は1件と数えるため、件数が水増しされることはない。
 */

export interface DateRange {
  from: JstDate | null
  to: JstDate | null
}

export const ALL_PERIOD: DateRange = { from: null, to: null }

/** 今日・今月・今年の集計範囲。先の日付で記録した決済が混ざらないよう、終わりの日も決める */
export const dayRange = (date: JstDate): DateRange => ({ from: date, to: date })

export function monthRange(date: JstDate): DateRange {
  const [year, month] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))]
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
  return { from: `${date.slice(0, 7)}-01`, to: addDays(next, -1) }
}

export const yearRange = (date: JstDate): DateRange => ({ from: `${date.slice(0, 4)}-01-01`, to: `${date.slice(0, 4)}-12-31` })

export interface Settlement extends ExitView {
  view: TradeView
}

export interface EquityPoint {
  at: JstDateTime
  pnl: number
  cumulative: number
  label: string
}

export interface GroupStats {
  key: string
  label: string
  /** 期間内にエントリーした取引数 */
  trades: number
  /** 期間内に全決済が完了した取引数 */
  closed: number
  wins: number
  losses: number
  draws: number
  winRate: number | null
  /** 期間内の決済による実現損益（コスト差引後） */
  realizedPnl: number
  averageWin: number | null
  averageLoss: number | null
  averageR: number | null
  /** 損失が1件もなければ Infinity、勝ちも負けもなければ null */
  profitFactor: number | null
}

export interface Stats extends GroupStats {
  open: number
  /** 実現損益のうち、まだ建玉が残っている取引の部分決済による分 */
  partialPnl: number
  totalCost: number
  averagePlannedRR: number | null
  maxDrawdown: number
  ruleEvaluated: number
  ruleFollowed: number
  ruleRate: number | null
  equity: EquityPoint[]
  bySymbol: GroupStats[]
  /** 古い月が先頭 */
  byMonth: GroupStats[]
  bySide: Record<Side, GroupStats>
}

interface Slice {
  entered: TradeView[]
  closed: TradeView[]
  settlements: Settlement[]
}

const defined = (values: (number | null)[]): number[] => values.filter((v): v is number => v !== null)

function profitFactor(wins: number, losses: number): number | null {
  if (losses === 0) return wins === 0 ? null : Number.POSITIVE_INFINITY
  return divide(wins, Math.abs(losses))
}

function summarize(key: string, label: string, { entered, closed, settlements }: Slice): GroupStats {
  const wins = closed.filter((v) => v.realizedPnl > 0).map((v) => v.realizedPnl)
  const losses = closed.filter((v) => v.realizedPnl < 0).map((v) => v.realizedPnl)
  return {
    key,
    label,
    trades: entered.length,
    closed: closed.length,
    wins: wins.length,
    losses: losses.length,
    draws: closed.length - wins.length - losses.length,
    winRate: divide(wins.length, closed.length),
    realizedPnl: sum(settlements.map((s) => s.pnl)),
    averageWin: average(wins),
    averageLoss: average(losses),
    averageR: average(defined(closed.map((v) => v.realizedR))),
    profitFactor: profitFactor(sum(wins), sum(losses)),
  }
}

/** 決済1回ごとの累積実現損益と、その最大の落ち込み幅（0以上） */
function equityCurve(settlements: Settlement[]) {
  let total = D(0)
  let peak = D(0)
  let maxDrawdown = D(0)
  const points = settlements.map((s): EquityPoint => {
    total = total.plus(s.pnl)
    if (total.gt(peak)) peak = total
    const drawdown = peak.minus(total)
    if (drawdown.gt(maxDrawdown)) maxDrawdown = drawdown
    return { at: s.exit.exitAt, pnl: s.pnl, cumulative: total.toNumber(), label: `${s.view.trade.code} ${s.view.trade.name}` }
  })
  return { points, maxDrawdown: maxDrawdown.toNumber() }
}

function ruleCompliance(closed: TradeView[]) {
  const evaluated = closed
    .map((v) => v.exits.map((e) => e.exit.ruleOk).filter((ok) => ok !== null))
    .filter((results) => results.length > 0)
  // 部分決済のうち1回でも守れていなければ、その取引は「遵守」と数えない
  const followed = evaluated.filter((results) => results.every(Boolean)).length
  return { ruleEvaluated: evaluated.length, ruleFollowed: followed, ruleRate: divide(followed, evaluated.length) }
}

function splitBy(slice: Slice, keys: { entered: (v: TradeView) => string; closed: (v: TradeView) => string; settlement: (s: Settlement) => string }) {
  const entered = groupBy(slice.entered, keys.entered)
  const closed = groupBy(slice.closed, keys.closed)
  const settlements = groupBy(slice.settlements, keys.settlement)
  const names = new Set([...entered.keys(), ...closed.keys(), ...settlements.keys()])
  return [...names].map((key) => ({
    key,
    slice: { entered: entered.get(key) ?? [], closed: closed.get(key) ?? [], settlements: settlements.get(key) ?? [] },
  }))
}

export function computeStats(views: TradeView[], range: DateRange = ALL_PERIOD): Stats {
  const inRange = (at: JstDateTime | null) =>
    at !== null && (range.from === null || jstDate(at) >= range.from) && (range.to === null || jstDate(at) <= range.to)

  const slice: Slice = {
    entered: views.filter((v) => inRange(v.trade.entryAt)),
    closed: views.filter((v) => inRange(v.closedAt)),
    settlements: views
      .flatMap((view) => view.exits.map((exit) => ({ ...exit, view })))
      .filter((s) => inRange(s.exit.exitAt))
      .sort((a, b) => a.exit.exitAt.localeCompare(b.exit.exitAt) || a.exit.createdAt.localeCompare(b.exit.createdAt)),
  }

  const { points, maxDrawdown } = equityCurve(slice.settlements)
  const codeOf = (v: TradeView) => v.trade.code
  const sideOf = (v: TradeView) => v.trade.side
  const latestName = new Map(views.toReversed().map((v) => [v.trade.code, v.trade.name]))
  const sides = new Map(
    splitBy(slice, { entered: sideOf, closed: sideOf, settlement: (s) => s.view.trade.side }).map((g) => [g.key, g.slice]),
  )
  const sideStats = (side: Side) =>
    summarize(side, SIDE_LABEL[side], sides.get(side) ?? { entered: [], closed: [], settlements: [] })

  return {
    ...summarize('all', '全体', slice),
    ...ruleCompliance(slice.closed),
    open: slice.entered.filter((v) => v.status === 'open').length,
    partialPnl: sum(slice.settlements.filter((s) => s.view.status === 'open').map((s) => s.pnl)),
    totalCost: sum(slice.settlements.map((s) => s.exit.cost)),
    averagePlannedRR: average(defined(slice.entered.map((v) => v.plannedRR))),
    maxDrawdown,
    equity: points,
    bySymbol: splitBy(slice, { entered: codeOf, closed: codeOf, settlement: (s) => s.view.trade.code })
      .map((g) => summarize(g.key, latestName.get(g.key) ?? '', g.slice))
      .sort((a, b) => b.realizedPnl - a.realizedPnl || a.key.localeCompare(b.key)),
    byMonth: splitBy(slice, {
      entered: (v) => jstMonth(v.trade.entryAt),
      closed: (v) => jstMonth(v.closedAt!),
      settlement: (s) => jstMonth(s.exit.exitAt),
    })
      .map((g) => summarize(g.key, g.key, g.slice))
      .sort((a, b) => a.key.localeCompare(b.key)),
    bySide: { long: sideStats('long'), short: sideStats('short') },
  }
}
