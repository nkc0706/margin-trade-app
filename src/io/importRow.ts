import type { AppSettings } from '../data/settings.ts'
import { exitMetrics, isStopOnLossSide } from '../domain/calc.ts'
import { ruleOkOf } from '../domain/choices.ts'
import { inputToJst, jstDate } from '../domain/dates.ts'
import { D, formatYen, parseNumberText, roundTo } from '../domain/numbers.ts'
import { normalizeCode, parseExitInput, parseTradeInput } from '../domain/records.ts'
import type { ExcursionMode, ExitInput, Side, TradeInput } from '../domain/types.ts'
import { SIDE_LABEL } from '../domain/types.ts'
import { cellText } from './excelHeaders.ts'
import { fromSerial, timeOfSerial } from './excelSerial.ts'
import type { HistoryField } from './historyTable.ts'
import { historyFieldLabel } from './historyTable.ts'
import type { SheetCell } from './xlsxReader.ts'
import { EMPTY_CELL } from './xlsxReader.ts'

/*
 * 取り込むExcel・CSVの1行を読み取る。
 * 読み取れない値はすべて errors に理由を残し、推測で補わない。
 */

/** 項目 → 列番号（0始まり） */
export type ColumnMapping = Partial<Record<HistoryField, number>>

export interface ImportOptions {
  /** 売買区分が書かれていない行の扱い。infer=損切り価格が下なら買建、上なら売建 */
  missingSide: 'infer' | Side
  /** MFE/MAE の列に入っている値の種類。null=未選択 */
  excursion: ExcursionMode | 'skip' | null
  /** マイナスで書かれたコストの扱い。expense=支払い / income=受取 / null=未選択 */
  negativeCost: 'expense' | 'income' | null
}

export interface RowContent {
  trade: TradeInput
  /** 決済されていない行なら null */
  exit: ExitInput | null
}

/** このアプリが付けたIDだけを取引IDとして信用する（既存Excelの「1, 2, 3…」は使わない） */
const OWN_ID = /^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|xl-[0-9a-f]{32}-\d+)$/

/** このアプリが書き出したファイルにある取引ID。ほかのExcelなら空文字 */
export function ownIdOf(reader: RowReader): string {
  const id = cellText(reader.cell('id')).toLowerCase()
  return OWN_ID.test(id) ? id : ''
}

const pad = (n: number | string) => String(n).padStart(2, '0')

const TIME_TEXT = /^(\d{1,2})(?::|時)(?:(\d{1,2})(?:(?::|分)(?:(\d{1,2})秒?)?)?)?$/
const DATE_TEXT = /^(\d{4})[/\-.年](\d{1,2})[/\-.月](\d{1,2})日?(?:\([^)]\)|[月火水木金土日]曜日?)?(?:[\sT]*(.+))?$/

function parseTime(text: string): string | null {
  const match = TIME_TEXT.exec(text.normalize('NFKC').trim().replace(/\+09:?00$/, ''))
  if (!match) return null
  const [hour, minute, second] = [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)]
  return hour > 23 || minute > 59 || second > 59 ? null : `${pad(hour)}:${pad(minute)}:${pad(second)}`
}

/** 計算誤差（2345.0999999 など）だけを取り除く。本当に桁の多い値はそのまま返して検証で弾く */
const cleanFloat = (value: number, digits: number) => {
  const rounded = roundTo(value, digits)
  return Math.abs(value - rounded) < 1e-7 ? rounded : value
}

/** エラーを記録せずに数値だけを取り出す。CSVのように数値が文字列で入っている場合も読む */
export function numericValue(cell: SheetCell | undefined): number | null {
  if (cell?.kind === 'number') return cell.value as number
  if (cell?.kind !== 'text') return null
  const parsed = parseNumberText(String(cell.value))
  return parsed.kind === 'ok' ? parsed.value : null
}

export class RowReader {
  readonly errors: string[] = []
  readonly notes: string[] = []
  private readonly row: SheetCell[]
  private readonly mapping: ColumnMapping

  constructor(row: SheetCell[], mapping: ColumnMapping) {
    this.row = row
    this.mapping = mapping
  }

  has(field: HistoryField): boolean {
    return this.mapping[field] !== undefined
  }

  cell(field: HistoryField): SheetCell {
    const column = this.mapping[field]
    return column === undefined ? EMPTY_CELL : (this.row[column] ?? EMPTY_CELL)
  }

  isBlank(field: HistoryField): boolean {
    return this.cell(field).kind === 'empty'
  }

  fail(field: HistoryField, detail: string): null {
    this.errors.push(`${historyFieldLabel(field)}: ${detail}`)
    return null
  }

  /** エラー値と未計算の数式をここで必ず止める */
  private usable(field: HistoryField): SheetCell | null {
    const cell = this.cell(field)
    if (cell.kind === 'error') return this.fail(field, `数式エラー（${cell.value}）`)
    if (cell.kind === 'uncalculated') return this.fail(field, '計算結果が保存されていない数式です。Excelで開いて上書き保存してください')
    return cell.kind === 'empty' ? null : cell
  }

  /** 空欄なら必ずエラーにする項目で使う */
  required<T>(field: HistoryField, value: T | null): T | null {
    if (this.isBlank(field)) return this.fail(field, '空欄です')
    return value
  }

  text(field: HistoryField): string {
    const cell = this.usable(field)
    if (!cell) return ''
    if (cell.kind === 'boolean') return cell.value ? 'TRUE' : 'FALSE'
    return typeof cell.value === 'number' ? D(cell.value).toFixed() : cell.value.trim()
  }

  number(field: HistoryField, digits: number): number | null {
    const cell = this.usable(field)
    if (!cell) return null
    if (cell.kind === 'number') return cleanFloat(cell.value as number, digits)
    if (cell.kind !== 'text') return this.fail(field, '数値ではありません')
    const parsed = parseNumberText(String(cell.value).replace(/(営業)?日間?$/, ''))
    if (parsed.kind === 'ok') return parsed.value
    return parsed.kind === 'empty' ? null : this.fail(field, `数値として読めません（${cell.value}）`)
  }

  confidence(): number | null {
    const stars = /^([★☆]+)$/.exec(cellText(this.cell('confidence')))
    return stars ? [...stars[1]!].filter((c) => c === '★').length : this.number('confidence', 0)
  }

  dateTime(dateField: 'entryAt' | 'exitAt', timeField: 'entryTime' | 'exitTime'): string | null {
    const cell = this.usable(dateField)
    if (!cell) return null
    const unreadable = () => this.fail(dateField, `日付として読めません（${cell.value}）`)
    let date: string
    let time = '00:00:00'
    if (typeof cell.value === 'number') {
      const converted = cell.kind === 'boolean' ? null : fromSerial(cell.value)
      if (!converted) return unreadable()
      date = converted.slice(0, 10)
      time = converted.slice(11, 19)
    } else {
      const match = DATE_TEXT.exec(cell.value.normalize('NFKC').trim())
      const parsedTime = match?.[4] === undefined ? time : parseTime(match[4])
      if (!match || parsedTime === null) return unreadable()
      date = `${match[1]}-${pad(match[2]!)}-${pad(match[3]!)}`
      time = parsedTime
    }
    if (!this.isBlank(timeField)) {
      const timeCell = this.usable(timeField)
      if (!timeCell) return null
      const parsed = timeCell.kind === 'boolean' ? null : typeof timeCell.value === 'number' ? timeOfSerial(timeCell.value) : parseTime(timeCell.value)
      if (parsed === null) return this.fail(timeField, `時刻として読めません（${timeCell.kind === 'boolean' ? cellText(timeCell) : timeCell.value}）`)
      time = parsed
    }
    return inputToJst(`${date}T${time}`) ?? unreadable()
  }

  side(): Side | null {
    const text = this.text('side').normalize('NFKC').toLowerCase()
    if (text === '') return null
    const buy = /買|ロング|^(long|buy|l|b)$/.test(text)
    const sell = /売|ショート|^(short|sell|s)$/.test(text)
    if (buy === sell) return this.fail('side', `買建・売建を判別できません（${text}）`)
    return buy ? 'long' : 'short'
  }
}

function readSide(reader: RowReader, options: ImportOptions, entryPrice: number | null, stopPrice: number | null): Side | null {
  const written = reader.side()
  if (written !== null || !reader.isBlank('side') || entryPrice === null || stopPrice === null) return written
  if (options.missingSide !== 'infer') return options.missingSide
  if (entryPrice === stopPrice) return reader.fail('side', '損切り価格がエントリー価格と同じため判定できません')
  const side = stopPrice < entryPrice ? 'long' : 'short'
  reader.notes.push(`売買区分を損切り価格の位置から「${SIDE_LABEL[side]}」と判定しました`)
  return side
}

const EVALUATION_FIELDS: HistoryField[] = ['cost', 'mfe', 'mae', 'outcome', 'basis', 'retry', 'rule', 'memo']

/** 決済されていない行なら null */
function readExit(reader: RowReader, settings: AppSettings, options: ImportOptions, entry: { qty: number | null; entryAt: string | null }) {
  if ((reader.number('exitCount', 0) ?? 0) > 1) {
    reader.errors.push('部分決済を含む取引です。1行からは復元できないため、JSONバックアップから復元してください')
    return null
  }
  if (reader.isBlank('exitPrice') && reader.isBlank('exitAt')) {
    const written = EVALUATION_FIELDS.filter((f) => !reader.isBlank(f) && !(f === 'cost' && numericValue(reader.cell(f)) === 0))
    if (written.length > 0) {
      reader.notes.push(`決済日時と決済価格が無いため建玉中として取り込みます（${written.map(historyFieldLabel).join('・')}は取り込みません）`)
    }
    return null
  }

  let cost = reader.number('cost', 2) ?? 0
  if (cost < 0) {
    if (options.negativeCost === null) reader.fail('cost', 'マイナスの値です。扱い（支払い／受取）を選んでください')
    if (options.negativeCost === 'expense') cost = -cost
  }

  const mode = options.excursion
  if (mode === null && (!reader.isBlank('mfe') || !reader.isBlank('mae'))) reader.errors.push('MFE・MAE: 値の種類（株価／金額）を選んでください')
  const excursion = (field: 'mfe' | 'mae') => {
    if (mode === 'skip' || mode === null) return null
    const value = reader.number(field, mode === 'price' ? 4 : 2)
    return value !== null && mode === 'amount' ? Math.abs(value) : value
  }

  const rule = reader.text('rule')
  const ruleOk = ruleOkOf(rule, settings.choices)
  if (rule !== '' && ruleOk === null) reader.notes.push(`ルール遵守「${rule}」は遵守か違反か判断できないため、遵守率には含めません`)

  let exitAt = reader.required('exitAt', reader.dateTime('exitAt', 'exitTime'))
  // 日付しか書かれていない同日決済は 0:00 になるため、エントリーより前にならないよう揃える
  if (exitAt && entry.entryAt && exitAt < entry.entryAt && jstDate(exitAt) === jstDate(entry.entryAt)) exitAt = entry.entryAt

  return {
    exitAt,
    price: reader.required('exitPrice', reader.number('exitPrice', 4)),
    // 決済株数の列が無いExcelは部分決済を記録できないため、全株の決済とみなす
    qty: reader.has('exitQty') ? reader.required('exitQty', reader.number('exitQty', 0)) : entry.qty,
    cost,
    costDetail: null,
    excursionMode: mode === 'amount' ? 'amount' : 'price',
    mfe: excursion('mfe'),
    mae: excursion('mae'),
    outcome: reader.text('outcome'),
    basis: reader.text('basis'),
    retry: reader.text('retry'),
    rule,
    ruleOk,
    memo: reader.text('memo'),
  }
}

/** Excelの損益は取り込まず、照合だけに使う。元の数式の誤りや売買区分の取り違えに気付けるようにする */
function comparePnl(reader: RowReader, trade: TradeInput, exit: ExitInput | null) {
  const cell = reader.cell('pnl')
  if (cell.kind === 'error' || cell.kind === 'uncalculated') {
    reader.notes.push(`実現損益の列は${cell.kind === 'error' ? `数式エラー（${cell.value}）` : '未計算の数式'}ですが、アプリで計算し直すため影響ありません`)
    return
  }
  const written = numericValue(cell)
  if (written === null || !exit) return
  const { pnl } = exitMetrics(trade, exit)
  if (Math.abs(pnl - written) > 1) {
    reader.notes.push(
      `Excelの損益（${formatYen(written, { signed: true })}）と再計算（${formatYen(pnl, { signed: true })}）が一致しません。アプリの計算を使います`,
    )
  }
}

/** 1つでも読み取れない値があれば null を返し、理由を reader.errors に残す。値の範囲外などは RecordError になる */
export function readRow(reader: RowReader, settings: AppSettings, options: ImportOptions): RowContent | null {
  const entryAt = reader.required('entryAt', reader.dateTime('entryAt', 'entryTime'))
  const code = reader.required('code', normalizeCode(reader.text('code')))
  const name = reader.text('name')
  if (name === '') reader.notes.push('銘柄名が空欄です')
  const entryPrice = reader.required('entryPrice', reader.number('entryPrice', 4))
  const stopPrice = reader.required('stopPrice', reader.number('stopPrice', 4))
  const qty = reader.required('qty', reader.number('qty', 0))

  const tradeFields = {
    entryAt,
    code,
    name,
    side: readSide(reader, options, entryPrice, stopPrice),
    entryPrice,
    stopPrice,
    targetPrice: reader.number('targetPrice', 4),
    qty,
    maxHoldDays: reader.number('maxHoldDays', 0),
    reason: reader.text('reason'),
    expectedMove: reader.text('expectedMove'),
    invalidation: reader.text('invalidation'),
    confidence: reader.confidence(),
    riskLimit: settings.riskLimit,
    riskOverReason: reader.text('riskOverReason'),
  }
  const exitFields = readExit(reader, settings, options, { qty, entryAt })
  if (reader.errors.length > 0) return null

  const trade = parseTradeInput(tradeFields)
  const exit = exitFields && parseExitInput(exitFields)
  if (trade.entryPrice === trade.stopPrice) {
    reader.notes.push('損切り価格がエントリー価格と同じため、予定RRと実現Rは計算できません')
  } else if (!isStopOnLossSide(trade.side, trade.entryPrice, trade.stopPrice)) {
    reader.notes.push(`${SIDE_LABEL[trade.side]}なのに損切り価格が利益側にあります。売買区分を確認してください`)
  }
  comparePnl(reader, trade, exit)
  return { trade, exit }
}

/** 入力列がすべて空の行（数式だけが先まで入力された行など）は、エラーにせず読み飛ばす */
export const isEmptyRow = (reader: RowReader): boolean =>
  (['entryAt', 'code', 'name', 'entryPrice', 'stopPrice', 'exitAt', 'exitPrice'] as const).every((field) => reader.isBlank(field))
