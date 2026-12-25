import { D, divide, sum } from './numbers.ts'
import type { ExcursionMode, Exit, ExitInput, JstDateTime, Side, Trade, TradeInput } from './types.ts'

/** 利益方向を正とした値幅 */
const favorableMove = (side: Side, entryPrice: number, price: number) =>
  side === 'long' ? D(price).minus(entryPrice) : D(entryPrice).minus(price)

export interface PlanMetrics {
  /** ABS(エントリー価格 - 損切り価格) */
  riskPerShare: number
  /** 予定損失 = 1株あたりリスク × 建株数 */
  plannedLoss: number
  /** 想定利益幅。利確価格が利益方向になければ0以下 */
  rewardPerShare: number | null
  plannedProfit: number | null
  /** 予定RR。リスクが0、または利確価格が利益方向になければ null */
  plannedRR: number | null
}

export type PlanInput = Pick<TradeInput, 'side' | 'entryPrice' | 'stopPrice' | 'targetPrice' | 'qty'>

export function planMetrics(plan: PlanInput): PlanMetrics {
  const risk = D(plan.entryPrice).minus(plan.stopPrice).abs()
  const reward = plan.targetPrice === null ? null : favorableMove(plan.side, plan.entryPrice, plan.targetPrice)
  return {
    riskPerShare: risk.toNumber(),
    plannedLoss: risk.times(plan.qty).toNumber(),
    rewardPerShare: reward?.toNumber() ?? null,
    plannedProfit: reward?.times(plan.qty).toNumber() ?? null,
    plannedRR: reward?.gt(0) ? divide(reward, risk) : null,
  }
}

/** 損切り価格が損失方向にあるか（買建なら下、売建なら上） */
export const isStopOnLossSide = (side: Side, entryPrice: number, stopPrice: number) =>
  favorableMove(side, entryPrice, stopPrice).lt(0)

/** 損失上限に収まる最大株数（単元株の倍数） */
export function maxQtyWithinLimit(riskPerShare: number, limit: number, lot = 100): number | null {
  if (riskPerShare <= 0) return null
  return D(limit).div(riskPerShare).div(lot).round(0, 0).times(lot).toNumber()
}

/**
 * MFE/MAE を決済株数分の金額（0以上の大きさ）に揃える。
 * 符号はここで取り除き、R換算時に一度だけ付けるので二重にマイナスが付くことはない。
 */
export function excursionAmount(
  kind: 'mfe' | 'mae',
  mode: ExcursionMode,
  value: number | null,
  context: { side: Side; entryPrice: number; qty: number },
): number | null {
  if (value === null) return null
  if (mode === 'amount') return Math.abs(value)
  const favorable = favorableMove(context.side, context.entryPrice, value)
  const move = kind === 'mfe' ? favorable : favorable.times(-1)
  return move.gt(0) ? move.times(context.qty).toNumber() : 0
}

export interface ExitMetrics {
  /** コスト差引前の損益 */
  grossPnl: number
  /** 実現損益（対応するコストを差し引いた後） */
  pnl: number
  /** 決済株数に対応する初期リスク金額 */
  riskAmount: number
  /** 実現R。リスクが0なら null */
  r: number | null
  mfeAmount: number | null
  maeAmount: number | null
  /** 0以上 */
  mfeR: number | null
  /** 0以下 */
  maeR: number | null
}

type ExitPricing = Pick<ExitInput, 'price' | 'qty' | 'cost' | 'excursionMode' | 'mfe' | 'mae'>

export function exitMetrics(trade: Pick<Trade, 'side' | 'entryPrice' | 'stopPrice'>, exit: ExitPricing): ExitMetrics {
  const gross = favorableMove(trade.side, trade.entryPrice, exit.price).times(exit.qty)
  const pnl = gross.minus(exit.cost)
  const riskAmount = D(trade.entryPrice).minus(trade.stopPrice).abs().times(exit.qty)
  const context = { side: trade.side, entryPrice: trade.entryPrice, qty: exit.qty }
  const mfeAmount = excursionAmount('mfe', exit.excursionMode, exit.mfe, context)
  const maeAmount = excursionAmount('mae', exit.excursionMode, exit.mae, context)
  const maeR = maeAmount === null ? null : divide(maeAmount, riskAmount)
  return {
    grossPnl: gross.toNumber(),
    pnl: pnl.toNumber(),
    riskAmount: riskAmount.toNumber(),
    r: divide(pnl, riskAmount),
    mfeAmount,
    maeAmount,
    mfeR: mfeAmount === null ? null : divide(mfeAmount, riskAmount),
    maeR: maeR === null ? null : -maeR || 0,
  }
}

export interface ExitView extends ExitMetrics {
  exit: Exit
}

/** 画面・集計・出力が共有する計算済みの取引。保存はせず、元データから毎回導出する */
export interface TradeView extends PlanMetrics {
  trade: Trade
  /** 決済日時の古い順 */
  exits: ExitView[]
  closedQty: number
  remainingQty: number
  /** 未決済数量が0になった場合のみ closed */
  status: 'open' | 'closed'
  isPartiallyClosed: boolean
  overLimit: boolean
  /** 確定した損益の合計（部分決済を含む） */
  realizedPnl: number
  /** 決済済み株数に対応する初期リスクで割った実現R */
  realizedR: number | null
  totalCost: number
  /** 決済株数で加重平均した決済価格 */
  averageExitPrice: number | null
  /** 残り株数がすべて損切りになった場合の損失 */
  remainingRisk: number
  /** 全決済が完了した日時 */
  closedAt: JstDateTime | null
}

const byExitOrder = (a: Exit, b: Exit) =>
  a.exitAt.localeCompare(b.exitAt) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export function buildTradeView(trade: Trade, tradeExits: Exit[]): TradeView {
  const plan = planMetrics(trade)
  const exits = tradeExits.toSorted(byExitOrder).map((exit) => ({ exit, ...exitMetrics(trade, exit) }))
  const closedQty = sum(exits.map((e) => e.exit.qty))
  const remainingQty = trade.qty - closedQty
  const realizedPnl = sum(exits.map((e) => e.pnl))
  const closed = remainingQty <= 0
  const turnover = exits.reduce((total, e) => total.plus(D(e.exit.price).times(e.exit.qty)), D(0))
  return {
    ...plan,
    trade,
    exits,
    closedQty,
    remainingQty,
    status: closed ? 'closed' : 'open',
    isPartiallyClosed: !closed && exits.length > 0,
    overLimit: plan.plannedLoss > trade.riskLimit,
    realizedPnl,
    realizedR: divide(realizedPnl, D(plan.riskPerShare).times(closedQty)),
    totalCost: sum(exits.map((e) => e.exit.cost)),
    averageExitPrice: divide(turnover, closedQty),
    remainingRisk: D(plan.riskPerShare).times(Math.max(0, remainingQty)).toNumber(),
    closedAt: closed ? (exits.at(-1)?.exit.exitAt ?? null) : null,
  }
}

/** `Map.groupBy` は iOS 17.4 以降でしか使えないため自前で用意する */
export function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/** 新しいエントリーが先頭 */
export function buildTradeViews(trades: Trade[], exits: Exit[]): TradeView[] {
  const exitsByTrade = groupBy(exits, (e) => e.tradeId)
  return trades
    .toSorted((a, b) => b.entryAt.localeCompare(a.entryAt) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .map((trade) => buildTradeView(trade, exitsByTrade.get(trade.id) ?? []))
}
