import type { AppDatabase } from '../data/database.ts'
import type { Environment } from '../data/environment.ts'
import { withReconnect } from '../data/errors.ts'
import type { AppSettings, ExcelTemplate } from '../data/settings.ts'
import { updateSettings } from '../data/settings.ts'
import { groupBy } from '../domain/calc.ts'
import type { ChoiceKey, ChoiceLists } from '../domain/choices.ts'
import { guessRuleOk } from '../domain/choices.ts'
import { formatDate, jstDate } from '../domain/dates.ts'
import { formatCount } from '../domain/numbers.ts'
import { assertConsistent } from '../domain/records.ts'
import type { ExcursionMode, TradeBundle, TradeInput } from '../domain/types.ts'
import { SIDE_LABEL } from '../domain/types.ts'
import { createSnapshot } from './backup.ts'
import { sha256Hex } from './checksum.ts'
import { decodeCsv, parseCsv } from './csv.ts'
import { cellText, matchHeaders } from './excelHeaders.ts'
import type { HistoryField } from './historyTable.ts'
import { TEST_MARKER } from './historyTable.ts'
import type { ColumnMapping, ImportOptions, RowContent } from './importRow.ts'
import { isEmptyRow, numericValue, ownIdOf, readRow, RowReader } from './importRow.ts'
import type { SheetCell, SheetData } from './xlsxReader.ts'
import { EMPTY_CELL, readXlsx } from './xlsxReader.ts'
import { columnName } from './xlsxWriter.ts'

/*
 * 既存Excel（またはCSV）の取引履歴を取り込む。
 *
 * 計算列（損益・Rなど）の値や数式は一切引き継がず、入力列だけを読んでアプリで計算し直す。
 * 読み取れない値や数式エラーがある行は理由を示して除外し、推測で補って取り込むことはしない。
 */

/** 取り込みに使う項目。画面の列割り当てはこの順に並べる */
export const IMPORT_FIELDS: HistoryField[] = [
  'entryAt', 'entryTime', 'code', 'name', 'side', 'entryPrice', 'stopPrice', 'targetPrice', 'qty', 'maxHoldDays',
  'reason', 'expectedMove', 'invalidation', 'confidence', 'riskOverReason',
  'exitAt', 'exitTime', 'exitPrice', 'exitQty', 'cost', 'mfe', 'mae', 'outcome', 'basis', 'retry', 'rule', 'memo',
  'pnl', 'id',
]

export const REQUIRED_FIELDS: HistoryField[] = ['entryAt', 'code', 'entryPrice', 'stopPrice', 'qty']

export interface ImportSource {
  fileName: string
  sheet: SheetData
  /** 見出しの行番号（0始まり） */
  headerRow: number
  mapping: ColumnMapping
}

export interface ImportRow {
  /** Excel上の行番号（1始まり） */
  rowNumber: number
  label: string
  status: 'ready' | 'duplicate' | 'error'
  errors: string[]
  notes: string[]
  bundle: TradeBundle | null
}

export function readSpreadsheet(fileName: string, data: Uint8Array): SheetData[] {
  if (!/\.csv$/i.test(fileName)) return readXlsx(data)
  const rows = parseCsv(decodeCsv(data)).map((row) =>
    row.map((text): SheetCell => {
      const value = text.replace(/^'(?=[=+\-@])/, '').trim()
      if (value === '') return EMPTY_CELL
      return /^#(REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!)$/.test(value)
        ? { kind: 'error', value, formula: null }
        : { kind: 'text', value, formula: null }
    }),
  )
  return [{ name: 'CSV', rows }]
}

export function initialMapping(sheet: SheetData, headerRow: number): ColumnMapping {
  const mapping: ColumnMapping = {}
  matchHeaders((sheet.rows[headerRow] ?? []).map(cellText)).forEach((field, column) => {
    if (field) mapping[field] = column
  })
  return mapping
}

/** 見出しに種類が明記されている場合だけ自動で決める */
export function excursionFromHeader(sheet: SheetData, headerRow: number, mapping: ColumnMapping): ExcursionMode | null {
  const headers = (['mfe', 'mae'] as const).flatMap((f) => (mapping[f] === undefined ? [] : [cellText(sheet.rows[headerRow]?.[mapping[f]!])]))
  if (headers.length === 0) return null
  if (headers.every((h) => /円|金額|含み/.test(h))) return 'amount'
  if (headers.every((h) => /価格|株価|単価/.test(h))) return 'price'
  return null
}

type SheetRange = Omit<ImportSource, 'fileName'>

/** 見出しより下の行から、指定した項目のセルだけを取り出す */
const cellsOf = ({ sheet, headerRow, mapping }: SheetRange, field: HistoryField): (SheetCell | undefined)[] => {
  const column = mapping[field]
  return column === undefined ? [] : sheet.rows.slice(headerRow + 1).map((row) => row[column])
}

/** 値の大きさから推測したMFE/MAEの種類。選択の参考として見せるだけで、自動では決めない */
export function guessExcursion(range: SheetRange): ExcursionMode | null {
  const entries = cellsOf(range, 'entryPrice').map(numericValue)
  const votes = (['mfe', 'mae'] as const).flatMap((field) =>
    cellsOf(range, field).flatMap((cell, i) => {
      const [value, entry] = [numericValue(cell), entries[i] ?? null]
      return value === null || value === 0 || entry === null ? [] : [value > entry * 0.7 && value < entry * 1.3]
    }),
  )
  if (votes.length === 0) return null
  return votes.filter(Boolean).length * 2 > votes.length ? 'price' : 'amount'
}

export const hasExcursion = (range: SheetRange): boolean =>
  (['mfe', 'mae'] as const).some((field) => cellsOf(range, field).some((cell) => cell !== undefined && cell.kind !== 'empty'))

export const hasNegativeCost = (range: SheetRange): boolean => cellsOf(range, 'cost').some((cell) => (numericValue(cell) ?? 0) < 0)

export interface FormulaError {
  address: string
  formula: string | null
  error: string
}

export interface SheetDiagnosis {
  name: string
  rows: number
  formulas: number
  errors: FormulaError[]
  uncalculated: number
}

/** ブック全体の数式とエラーの一覧。元のExcelのどこが壊れているかを利用者に示す */
export const diagnose = (sheets: SheetData[]): SheetDiagnosis[] =>
  sheets.map((sheet) => {
    const result: SheetDiagnosis = { name: sheet.name, rows: sheet.rows.length, formulas: 0, errors: [], uncalculated: 0 }
    sheet.rows.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (cell.formula !== null) result.formulas++
        if (cell.kind === 'uncalculated') result.uncalculated++
        if (cell.kind === 'error') result.errors.push({ address: `${columnName(c)}${r + 1}`, formula: cell.formula, error: String(cell.value) })
      }),
    )
    return result
  })

// ---------------------------------------------------------------- 取り込み計画

export interface ImportContext {
  settings: AppSettings
  environment: Environment
  /** 登録済みの全取引。同じ行を二重に取り込まないための照合に使う */
  existing: TradeBundle[]
  now?: number
}

interface PlannedRow {
  rowNumber: number
  label: string
  reader: RowReader
  /** 1つでもエラーがあれば null */
  content: RowContent | null
  status: ImportRow['status']
  id: string
}

const describeContent = ({ trade, exit }: RowContent) =>
  `${formatDate(jstDate(trade.entryAt))} ${trade.code} ${trade.name} ${SIDE_LABEL[trade.side]} ${formatCount(trade.qty)}株${exit ? '・決済済み' : ''}`

const describeRaw = (reader: RowReader) =>
  [cellText(reader.cell('code')), cellText(reader.cell('name'))].filter((t) => t !== '').join(' ') || '（銘柄不明）'

const toBundle = ({ trade, exit }: RowContent, id: string, createdAt: string, importedFrom: string): TradeBundle => {
  const meta = { createdAt, updatedAt: createdAt, editedAt: null }
  return {
    trade: { ...trade, ...meta, id, importedFrom },
    exits: exit ? [{ ...exit, ...meta, id: `${id}-e1`, tradeId: id }] : [],
  }
}

function readRows({ sheet, headerRow, mapping }: ImportSource, options: ImportOptions, { settings, environment }: ImportContext): PlannedRow[] {
  const marker = sheet.rows[headerRow]!.findIndex((cell) => cellText(cell) === TEST_MARKER.header)
  const rows: PlannedRow[] = []
  for (let index = headerRow + 1; index < sheet.rows.length; index++) {
    const cells = sheet.rows[index]!
    const reader = new RowReader(cells, mapping)
    if (isEmptyRow(reader)) continue
    let content: RowContent | null = null
    try {
      content = readRow(reader, settings, options)
      if (content) assertConsistent(toBundle(content, 'check', '', ''))
    } catch (error) {
      reader.errors.push(error instanceof Error ? error.message : String(error))
    }
    if (environment === 'production' && marker >= 0 && cellText(cells[marker]) === TEST_MARKER.value) {
      reader.errors.push('テストモードで書き出した取引のため、本番データには取り込めません')
    }
    const valid = reader.errors.length === 0 ? content : null
    rows.push({
      rowNumber: index + 1,
      label: content ? describeContent(content) : describeRaw(reader),
      reader,
      content: valid,
      status: valid ? 'ready' : 'error',
      id: ownIdOf(reader),
    })
  }
  return rows
}

/** このアプリが書き出したファイルは、書かれている取引IDで照合する。エラーのある行も含めて渡すこと */
function matchOwnIds(rows: PlannedRow[], existing: TradeBundle[]) {
  const registered = new Set(existing.map((b) => b.trade.id))
  for (const [id, group] of groupBy(rows, (r) => r.id)) {
    for (const row of group) {
      if (registered.has(id)) row.status = 'duplicate'
      else if (group.length > 1) {
        // 「決済明細」などを選んだ場合。読み取れた1行だけを取り込むと、残りの決済が失われる
        row.status = 'error'
        row.reader.errors.push('同じ取引IDの行が複数あります。1取引1行の「履歴」を取り込むか、JSONバックアップから復元してください')
      }
    }
  }
}

const TRADE_KEYS = ['name', 'side', 'targetPrice', 'maxHoldDays', 'reason', 'expectedMove', 'invalidation', 'confidence', 'riskOverReason'] as const
const EXIT_KEYS = ['exitAt', 'price', 'qty', 'cost', 'mfe', 'mae', 'outcome', 'basis', 'retry', 'rule', 'memo'] as const

/** 行と登録済みの取引で一致する項目の数。同じ取引かどうかの目安にする */
function similarity({ trade, exit }: RowContent, saved: TradeBundle): number {
  const tradeScore = TRADE_KEYS.filter((key) => trade[key] === saved.trade[key]).length
  if (!exit) return tradeScore + (saved.exits.length === 0 ? EXIT_KEYS.length : 0)
  return tradeScore + Math.max(0, ...saved.exits.map((e) => EXIT_KEYS.filter((key) => exit[key] === e[key]).length))
}

const IMPORTED_ID = /^(xl-[0-9a-f]{32})-\d+$/

/** 取引を見分ける項目。後から決済やメモを書き足しても変わらないものだけを使う */
const identityOf = ({ entryAt, code, entryPrice, stopPrice, qty }: TradeInput) => JSON.stringify([entryAt, code, entryPrice, stopPrice, qty])

/**
 * ほかのExcelの行に、内容から決まる取引IDを付ける。同じファイルをもう一度取り込んでも同じIDになる。
 *
 * 1つの建玉を2行に分けて決済した記録のように、エントリー内容が同じ行が複数あるときは、
 * 登録済みの取引と内容が最も近い行どうしを組にする。行の順番で決めると、前回エラーだった行を
 * 直しただけで番号がずれ、別の取引を登録済みと取り違えてしまう。
 */
async function matchByContent(rows: PlannedRow[], existing: TradeBundle[]) {
  const isImported = ({ trade }: TradeBundle) => IMPORTED_ID.test(trade.id)
  const imported = groupBy(existing.filter(isImported), (b) => b.trade.id.replace(IMPORTED_ID, '$1'))
  const typed = new Set(existing.filter((b) => !isImported(b)).map((b) => identityOf(b.trade)))
  for (const [identity, group] of groupBy(rows, (row) => identityOf(row.content!.trade))) {
    const base = `xl-${(await sha256Hex(identity)).slice(0, 32)}`
    const registered = imported.get(base) ?? []
    const pairs = group
      .flatMap((row) => registered.map((saved) => ({ row, saved, score: similarity(row.content!, saved) })))
      .sort((a, b) => b.score - a.score || a.row.rowNumber - b.row.rowNumber)
    const taken = new Set<TradeBundle>()
    for (const { row, saved } of pairs) {
      if (row.status === 'duplicate' || taken.has(saved)) continue
      row.status = 'duplicate'
      taken.add(saved)
    }

    const used = new Set(registered.map((b) => b.trade.id))
    let number = 0
    for (const row of group) {
      if (row.status === 'duplicate') continue
      do number++
      while (used.has(`${base}-${number}`))
      row.id = `${base}-${number}`
      if (registered.length > 0 || typed.has(identity)) {
        row.reader.notes.push('エントリーの日時・価格・株数が同じ取引が、すでに登録されています。別の取引か確認してください')
      }
    }
  }
}

export async function planImport(source: ImportSource, options: ImportOptions, context: ImportContext): Promise<ImportRow[]> {
  const { existing, now = Date.now() } = context
  const rows = readRows(source, options, context)
  matchOwnIds(rows.filter((row) => row.id !== ''), existing)
  await matchByContent(rows.filter((row) => row.id === '' && row.content), existing)

  return rows.map(({ rowNumber, label, reader, content, status, id }, order) => ({
    rowNumber,
    label,
    status,
    errors: status === 'error' ? reader.errors : [],
    notes: reader.notes,
    bundle:
      content && status === 'ready'
        ? // 同じ日時の取引でも元の行順を保てるよう、1行ごとに1ミリ秒ずらす
          toBundle(content, id, new Date(now + order).toISOString(), `${source.fileName} / ${source.sheet.name} / ${rowNumber}行目`)
        : null,
  }))
}

// ---------------------------------------------------------------- 取り込みの実行

/** 取り込んだ列構成を、以後のExcel出力の並びとして使えるようにする */
export function templateOf({ fileName, sheet, headerRow, mapping }: ImportSource): ExcelTemplate {
  const headers = sheet.rows[headerRow] ?? []
  const fieldAt = new Map(Object.entries(mapping).map(([field, column]) => [column, field]))
  return {
    source: fileName,
    columns: Array.from({ length: headers.length }, (_, i) => ({ header: cellText(headers[i]), field: fieldAt.get(i) ?? null })),
  }
}

export function choicesFromSheet(current: ChoiceLists, lists: Partial<Record<ChoiceKey, string[]>>): ChoiceLists {
  const next = { ...current }
  for (const [key, labels] of Object.entries(lists) as [ChoiceKey, string[]][]) {
    next[key] = labels.map((label) => ({ label, ok: key === 'rule' ? guessRuleOk(label) : null }))
  }
  return next
}

export async function commitImport(
  db: AppDatabase,
  environment: Environment,
  rows: ImportRow[],
  settingsPatch: Partial<Pick<AppSettings, 'choices' | 'excelTemplate'>>,
): Promise<number> {
  const bundles = rows.flatMap((row) => (row.status === 'ready' && row.bundle ? [row.bundle] : []))
  await createSnapshot(db, environment, 'Excel取り込みの前')
  return withReconnect(db, () =>
    db.transaction('rw', db.trades, db.exits, db.settings, async () => {
      await db.trades.bulkAdd(bundles.map((b) => b.trade))
      await db.exits.bulkAdd(bundles.flatMap((b) => b.exits))
      await updateSettings(db, settingsPatch)
      return bundles.length
    }),
  )
}
