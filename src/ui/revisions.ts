import type { RevisionAction, RevisionRecord } from '../data/database.ts'
import { formatDateTime, formatTimestamp } from '../domain/dates.ts'
import { formatCount, formatPrice, formatYen } from '../domain/numbers.ts'
import type { Exit, Trade, TradeBundle } from '../domain/types.ts'
import { SIDE_LABEL } from '../domain/types.ts'
import { ENTRY_LABEL, EXIT_LABEL } from '../domain/validation.ts'

/** 修正履歴で「何がどう変わったか」を示すための差分 */

export const ACTION_LABEL: Record<RevisionAction, string> = {
  'edit-trade': '取引を修正',
  'edit-exit': '決済を修正',
  'delete-exit': '決済を削除',
  'delete-trade': '取引を削除',
  revert: '以前の内容に戻した',
}

const price = (v: number | null) => (v === null ? 'なし' : `${formatPrice(v)}円`)
const text = (v: string) => (v === '' ? '空欄' : v.length > 40 ? `${v.slice(0, 40)}…` : v)
const count = (unit: string) => (v: number | null) => (v === null ? 'なし' : `${formatCount(v)}${unit}`)

const TRADE_FIELDS: [string, (t: Trade) => string][] = [
  [ENTRY_LABEL.entryAt, (t) => formatDateTime(t.entryAt)],
  [ENTRY_LABEL.code, (t) => t.code],
  [ENTRY_LABEL.name, (t) => text(t.name)],
  [ENTRY_LABEL.side, (t) => SIDE_LABEL[t.side]],
  [ENTRY_LABEL.entryPrice, (t) => price(t.entryPrice)],
  [ENTRY_LABEL.stopPrice, (t) => price(t.stopPrice)],
  [ENTRY_LABEL.targetPrice, (t) => price(t.targetPrice)],
  [ENTRY_LABEL.qty, (t) => count('株')(t.qty)],
  [ENTRY_LABEL.maxHoldDays, (t) => count('日')(t.maxHoldDays)],
  [ENTRY_LABEL.confidence, (t) => count('')(t.confidence)],
  [ENTRY_LABEL.reason, (t) => text(t.reason)],
  [ENTRY_LABEL.expectedMove, (t) => text(t.expectedMove)],
  [ENTRY_LABEL.invalidation, (t) => text(t.invalidation)],
  [ENTRY_LABEL.riskOverReason, (t) => text(t.riskOverReason)],
]

const EXIT_FIELDS: [string, (e: Exit) => string][] = [
  [EXIT_LABEL.exitAt, (e) => formatDateTime(e.exitAt)],
  [EXIT_LABEL.price, (e) => price(e.price)],
  [EXIT_LABEL.qty, (e) => count('株')(e.qty)],
  [EXIT_LABEL.cost, (e) => formatYen(e.cost)],
  [EXIT_LABEL.excursionMode, (e) => (e.excursionMode === 'price' ? '株価' : '金額')],
  [EXIT_LABEL.mfe, (e) => price(e.mfe)],
  [EXIT_LABEL.mae, (e) => price(e.mae)],
  [EXIT_LABEL.outcome, (e) => text(e.outcome)],
  [EXIT_LABEL.basis, (e) => text(e.basis)],
  [EXIT_LABEL.retry, (e) => text(e.retry)],
  [EXIT_LABEL.rule, (e) => text(e.rule)],
  [EXIT_LABEL.memo, (e) => text(e.memo)],
]

function compare<T>(fields: [string, (value: T) => string][], before: T, after: T): string[] {
  return fields.flatMap(([label, show]) => {
    const [from, to] = [show(before), show(after)]
    return from === to ? [] : [`${label}：${from} → ${to}`]
  })
}

const describeExit = (e: Exit) => `${formatDateTime(e.exitAt)} ${formatPrice(e.price)}円 ${formatCount(e.qty)}株`

function describeChanges(before: TradeBundle, after: TradeBundle): string[] {
  const later = new Map(after.exits.map((e) => [e.id, e]))
  return [
    ...compare(TRADE_FIELDS, before.trade, after.trade),
    ...before.exits.flatMap((exit) => {
      const next = later.get(exit.id)
      return next ? compare(EXIT_FIELDS, exit, next) : [`削除した決済：${describeExit(exit)}`]
    }),
  ]
}

export interface RevisionView {
  seq: number
  title: string
  changes: string[]
  /** 戻した場合の決済記録の数 */
  exitCount: number
}

/** 新しい順の履歴について、それぞれの直後の状態と比べて変更点を求める */
export function describeRevisions(revisions: RevisionRecord[], current: TradeBundle): RevisionView[] {
  return revisions.map((revision, index) => ({
    seq: revision.seq,
    title: `${formatTimestamp(revision.at)}　${ACTION_LABEL[revision.action]}`,
    changes: describeChanges(revision.before, index === 0 ? current : revisions[index - 1]!.before),
    exitCount: revision.before.exits.length,
  }))
}
