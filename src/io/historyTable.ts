import type { ExitView, TradeView } from '../domain/calc.ts'
import type { HoldingMode } from '../domain/calendar.ts'
import { holdingDays } from '../domain/calendar.ts'
import { jstDate, timestampToJst } from '../domain/dates.ts'
import { divide, sum } from '../domain/numbers.ts'
import type { Timestamp } from '../domain/types.ts'
import { SIDE_LABEL } from '../domain/types.ts'
import type { Environment } from '../data/environment.ts'
import type { ExcelTemplate } from '../data/settings.ts'
import type { CellFormat, Column } from './xlsxWriter.ts'

/*
 * 「履歴」（1取引1行）と「決済明細」（1決済1行）の列定義。
 * CSV・Excel出力・Excel取り込みが同じ定義を共有する。
 */

export type HistoryField =
  | 'no' | 'entryAt' | 'entryTime' | 'code' | 'name' | 'entryPrice' | 'stopPrice' | 'targetPrice' | 'qty' | 'maxHoldDays'
  | 'reason' | 'expectedMove' | 'invalidation' | 'confidence'
  | 'exitAt' | 'exitTime' | 'exitPrice' | 'exitQty' | 'cost' | 'mfe' | 'mae' | 'outcome' | 'basis' | 'retry' | 'rule' | 'memo'
  | 'riskPerShare' | 'plannedLoss' | 'plannedProfit' | 'plannedRR' | 'pnl' | 'realizedR' | 'mfeR' | 'maeR'
  | 'side' | 'status' | 'remainingQty' | 'exitCount' | 'holdDays' | 'riskLimit' | 'riskOverReason'
  | 'createdAt' | 'editedAt' | 'importedFrom' | 'id' | 'environment'

export interface TableContext {
  holdingMode: HoldingMode
  environment: Environment
}

/** テストモードの書き出しだけに付ける目印。取り込むときに見分け、本番データへ混ざることを防ぐ */
export const TEST_MARKER = { header: 'データ区分', value: 'テスト' } as const

/** 日時の列（format が datetime/date/time）は日本時間の文字列を返し、出力側で形式に合わせて変換する */
export interface TableColumn<Row, Field extends string = string> extends Column {
  field: Field
  format: CellFormat
  value: (row: Row, index: number, context: TableContext) => string | number | null
}

const jst = (value: Timestamp | null) => (value === null ? null : timestampToJst(value))

/** 部分決済では、最後に入力された評価をその取引の評価とする */
const lastText = (view: TradeView, key: 'outcome' | 'basis' | 'retry' | 'rule') =>
  view.exits.findLast((e) => e.exit[key] !== '')?.exit[key] ?? ''

const memoOf = (view: TradeView) => {
  const memos = view.exits.map((e, i) => ({ memo: e.exit.memo, no: i + 1 })).filter((m) => m.memo !== '')
  return view.exits.length <= 1 ? (memos[0]?.memo ?? '') : memos.map((m) => `【決済${m.no}】${m.memo}`).join('\n')
}

/** 記録のある決済だけを合計する。1件も記録がなければ空欄 */
const total = (view: TradeView, pick: (e: ExitView) => number | null) => {
  const values = view.exits.map(pick).filter((v) => v !== null)
  return values.length === 0 ? null : sum(values)
}

/** 記録のある決済に対応するリスクだけを分母にする */
const totalR = (view: TradeView, pick: (e: ExitView) => number | null) => {
  const amount = total(view, pick)
  return amount === null ? null : divide(amount, sum(view.exits.filter((e) => pick(e) !== null).map((e) => e.riskAmount)))
}

const negative = (value: number | null) => (value === null ? null : -value || 0)
const hasExit = (view: TradeView) => view.exits.length > 0
const lastExitAt = (view: TradeView) => view.exits.at(-1)?.exit.exitAt ?? null

type HistoryColumn = TableColumn<TradeView, HistoryField>

const column = (
  field: HistoryField,
  header: string,
  width: number,
  format: CellFormat,
  value: HistoryColumn['value'],
  extra = false,
): HistoryColumn => ({ field, header, width, format, value, extra })

export const HISTORY_COLUMNS: HistoryColumn[] = [
  column('no', 'No.', 6, 'count', (_, i) => i + 1),
  column('entryAt', 'エントリー日時', 17, 'datetime', (v) => v.trade.entryAt),
  column('code', '銘柄コード', 11, 'text', (v) => v.trade.code),
  column('name', '銘柄名', 22, 'text', (v) => v.trade.name),
  column('entryPrice', 'エントリー価格', 13, 'price', (v) => v.trade.entryPrice),
  column('stopPrice', '損切り価格', 12, 'price', (v) => v.trade.stopPrice),
  column('targetPrice', '想定利確価格', 13, 'price', (v) => v.trade.targetPrice),
  column('qty', '株数', 9, 'count', (v) => v.trade.qty),
  column('maxHoldDays', '最大保有日数', 11, 'count', (v) => v.trade.maxHoldDays),
  column('reason', 'エントリー理由', 34, 'wrap', (v) => v.trade.reason),
  column('expectedMove', '想定値動き', 30, 'wrap', (v) => v.trade.expectedMove),
  column('invalidation', '無効化条件', 30, 'wrap', (v) => v.trade.invalidation),
  column('confidence', '確信度', 8, 'count', (v) => v.trade.confidence),
  column('exitAt', '決済日時', 17, 'datetime', lastExitAt),
  column('exitPrice', '決済価格', 12, 'price', (v) => v.averageExitPrice),
  column('exitQty', '決済株数', 10, 'count', (v) => (hasExit(v) ? v.closedQty : null)),
  column('cost', '手数料等', 10, 'money', (v) => (hasExit(v) ? v.totalCost : null)),
  column('mfe', 'MFE(円)', 10, 'money', (v) => total(v, (e) => e.mfeAmount)),
  column('mae', 'MAE(円)', 10, 'money', (v) => negative(total(v, (e) => e.maeAmount))),
  column('outcome', '予想結果', 13, 'text', (v) => lastText(v, 'outcome')),
  column('basis', '根拠評価', 13, 'text', (v) => lastText(v, 'basis')),
  column('retry', '再試行判断', 16, 'text', (v) => lastText(v, 'retry')),
  column('rule', 'ルール遵守', 12, 'text', (v) => lastText(v, 'rule')),
  column('memo', '振り返りメモ', 40, 'wrap', memoOf),
  column('riskPerShare', '1株あたりリスク', 12, 'price', (v) => v.riskPerShare),
  column('plannedLoss', '予定損失', 11, 'money', (v) => v.plannedLoss),
  column('plannedRR', '予定RR', 9, 'ratio', (v) => v.plannedRR),
  column('pnl', '実現損益', 12, 'money', (v) => (hasExit(v) ? v.realizedPnl : null)),
  column('realizedR', '実現R', 9, 'ratio', (v) => v.realizedR),
  column('mfeR', 'MFE(R)', 9, 'ratio', (v) => totalR(v, (e) => e.mfeAmount)),
  column('maeR', 'MAE(R)', 9, 'ratio', (v) => negative(totalR(v, (e) => e.maeAmount))),
  column('side', '売買区分', 9, 'text', (v) => SIDE_LABEL[v.trade.side], true),
  column('status', '状態', 10, 'text', (v) => (v.status === 'closed' ? '決済済み' : v.isPartiallyClosed ? '一部決済' : '建玉中'), true),
  column('remainingQty', '未決済株数', 10, 'count', (v) => v.remainingQty, true),
  column('exitCount', '決済回数', 9, 'count', (v) => v.exits.length, true),
  column('holdDays', '保有日数', 9, 'count', (v, _, { holdingMode }) => {
    const last = lastExitAt(v)
    return last ? holdingDays(jstDate(v.trade.entryAt), jstDate(last), holdingMode) : null
  }, true),
  column('riskLimit', '損失上限(登録時)', 13, 'money', (v) => v.trade.riskLimit, true),
  column('riskOverReason', '上限超過の理由', 28, 'wrap', (v) => v.trade.riskOverReason, true),
  column('createdAt', '登録日時', 17, 'datetime', (v) => jst(v.trade.createdAt), true),
  column('editedAt', '修正日時', 17, 'datetime', (v) => jst(v.trade.editedAt), true),
  column('importedFrom', '取り込み元', 24, 'text', (v) => v.trade.importedFrom, true),
  column('id', '取引ID', 38, 'text', (v) => v.trade.id, true),
]

/** 既存Excelが日付と時刻を別の列に分けている場合にだけ使う列 */
const TIME_COLUMNS: HistoryColumn[] = [
  column('entryTime', 'エントリー時刻', 11, 'time', (v) => v.trade.entryAt),
  column('exitTime', '決済時刻', 11, 'time', lastExitAt),
]

const TEST_COLUMN = column('environment', TEST_MARKER.header, 10, 'text', () => TEST_MARKER.value, true)

const COLUMN_BY_FIELD = new Map([...HISTORY_COLUMNS, ...TIME_COLUMNS, TEST_COLUMN].map((c) => [c.field as string, c]))

export const historyFieldLabel = (field: HistoryField): string => COLUMN_BY_FIELD.get(field)?.header ?? field

/**
 * 出力する列の並び。既存Excelを取り込んだことがあれば、その列順と見出しを再現し、
 * 元のExcelに無い項目は右側へ追加する。
 */
export function historyColumns(template: ExcelTemplate | null, environment: Environment): HistoryColumn[] {
  const marker = environment === 'test' ? [TEST_COLUMN] : []
  if (!template) return [...HISTORY_COLUMNS, ...marker]
  // 目印は環境に応じて付け直すので、取り込んだ列構成に含まれていても引き継がない
  const templateColumns = template.columns.filter((c) => c.field !== 'environment')
  const used = new Set(templateColumns.map((c) => c.field))
  const original = templateColumns.map(({ header, field }, index): HistoryColumn => {
    const known = field === null ? undefined : COLUMN_BY_FIELD.get(field)
    // 用途の分からない列も空欄で残し、元の「履歴」へそのまま貼り付けられる列位置を保つ
    if (!known) return { field: 'no', header: header || `(${index + 1}列目)`, width: 12, format: 'text', value: () => null }
    const splitTime = (known.field === 'entryAt' && used.has('entryTime')) || (known.field === 'exitAt' && used.has('exitTime'))
    return { ...known, header: header || known.header, format: splitTime ? 'date' : known.format, extra: false }
  })
  const added = HISTORY_COLUMNS.filter((c) => c.field !== 'no' && !used.has(c.field)).map((c) => ({ ...c, extra: true }))
  return [...original, ...added, ...marker]
}

export interface ExitRow {
  view: TradeView
  exit: ExitView
  /** 何回目の決済か（1始まり） */
  no: number
}

export const exitRows = (views: TradeView[]): ExitRow[] =>
  views.flatMap((view) => view.exits.map((exit, i) => ({ view, exit, no: i + 1 })))

const exitColumn = (header: string, width: number, format: CellFormat, value: (row: ExitRow) => string | number | null): TableColumn<ExitRow> => ({
  field: header,
  header,
  width,
  format,
  value,
})

const detail = (key: 'fee' | 'interest' | 'stockLoan' | 'other') => (row: ExitRow) => row.exit.exit.costDetail?.[key] ?? null

const EXIT_COLUMNS: TableColumn<ExitRow>[] = [
  exitColumn('決済日時', 17, 'datetime', (r) => r.exit.exit.exitAt),
  exitColumn('銘柄コード', 11, 'text', (r) => r.view.trade.code),
  exitColumn('銘柄名', 22, 'text', (r) => r.view.trade.name),
  exitColumn('売買区分', 9, 'text', (r) => SIDE_LABEL[r.view.trade.side]),
  exitColumn('決済回', 8, 'count', (r) => r.no),
  exitColumn('エントリー日時', 17, 'datetime', (r) => r.view.trade.entryAt),
  exitColumn('エントリー価格', 13, 'price', (r) => r.view.trade.entryPrice),
  exitColumn('損切り価格', 12, 'price', (r) => r.view.trade.stopPrice),
  exitColumn('建株数', 9, 'count', (r) => r.view.trade.qty),
  exitColumn('決済価格', 12, 'price', (r) => r.exit.exit.price),
  exitColumn('決済株数', 10, 'count', (r) => r.exit.exit.qty),
  exitColumn('コスト差引前損益', 13, 'money', (r) => r.exit.grossPnl),
  exitColumn('コスト合計', 11, 'money', (r) => r.exit.exit.cost),
  exitColumn('手数料', 10, 'money', detail('fee')),
  exitColumn('買方金利', 10, 'money', detail('interest')),
  exitColumn('貸株料・逆日歩', 12, 'money', detail('stockLoan')),
  exitColumn('その他コスト', 11, 'money', detail('other')),
  exitColumn('実現損益', 12, 'money', (r) => r.exit.pnl),
  exitColumn('初期リスク金額', 12, 'money', (r) => r.exit.riskAmount),
  exitColumn('実現R', 9, 'ratio', (r) => r.exit.r),
  exitColumn('MFE・MAEの入力方法', 13, 'text', (r) => (r.exit.exit.excursionMode === 'price' ? '価格' : '金額')),
  exitColumn('MFE入力値', 11, 'price', (r) => r.exit.exit.mfe),
  exitColumn('MAE入力値', 11, 'price', (r) => r.exit.exit.mae),
  exitColumn('MFE(円)', 10, 'money', (r) => r.exit.mfeAmount),
  exitColumn('MAE(円)', 10, 'money', (r) => negative(r.exit.maeAmount)),
  exitColumn('MFE(R)', 9, 'ratio', (r) => r.exit.mfeR),
  exitColumn('MAE(R)', 9, 'ratio', (r) => r.exit.maeR),
  exitColumn('予想結果', 13, 'text', (r) => r.exit.exit.outcome),
  exitColumn('根拠評価', 13, 'text', (r) => r.exit.exit.basis),
  exitColumn('再試行判断', 16, 'text', (r) => r.exit.exit.retry),
  exitColumn('ルール遵守', 12, 'text', (r) => r.exit.exit.rule),
  exitColumn('振り返りメモ', 40, 'wrap', (r) => r.exit.exit.memo),
  exitColumn('登録日時', 17, 'datetime', (r) => jst(r.exit.exit.createdAt)),
  exitColumn('修正日時', 17, 'datetime', (r) => jst(r.exit.exit.editedAt)),
  exitColumn('取引ID', 38, 'text', (r) => r.view.trade.id),
  exitColumn('決済ID', 38, 'text', (r) => r.exit.exit.id),
]

export const exitColumns = (environment: Environment): TableColumn<ExitRow>[] =>
  environment === 'test' ? [...EXIT_COLUMNS, exitColumn(TEST_MARKER.header, 10, 'text', () => TEST_MARKER.value)] : EXIT_COLUMNS
