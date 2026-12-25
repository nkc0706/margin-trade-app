import { isJstDateTime, isTimestamp, jstDate } from './dates.ts'
import { D } from './numbers.ts'
import type { CostDetail, Exit, ExitInput, Trade, TradeBundle, TradeInput } from './types.ts'

/*
 * 保存されるデータが満たすべき条件。画面からの登録・Excel取り込み・バックアップ復元の
 * すべてがここを通るため、不正なデータはどの経路からもデータベースに入らない。
 */

export class RecordError extends Error {
  override name = 'RecordError'
}

export const LIMITS = {
  price: 100_000_000,
  qty: 100_000_000,
  amount: 100_000_000_000,
  priceDecimals: 4,
  amountDecimals: 2,
  holdDays: 3650,
  shortText: 60,
  longText: 10_000,
} as const

export const CODE_PATTERN = /^[0-9A-Z]{4,5}$/

/** 全角・小文字・「7203.T」形式を証券コードの表記へ揃える */
export const normalizeCode = (text: string): string =>
  text
    .normalize('NFKC')
    .trim()
    .toUpperCase()
    .replace(/\.(T|JP|TYO)$/, '')

type Raw = Record<string, unknown>

const fail = (label: string, detail: string): never => {
  throw new RecordError(`${label}: ${detail}`)
}

const decimalsOf = (value: number) => {
  const text = D(value).toFixed()
  return text.includes('.') ? text.length - text.indexOf('.') - 1 : 0
}

function numberIn(raw: Raw, key: string, label: string, rule: { min: number; max: number; decimals: number }): number {
  const value = raw[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) return fail(label, '数値ではありません')
  if (value < rule.min || value > rule.max) return fail(label, `範囲外の値です（${value}）`)
  if (decimalsOf(value) > rule.decimals) return fail(label, `小数点以下の桁数が多すぎます（${value}）`)
  return value || 0
}

const orNull = <T>(raw: Raw, key: string, read: () => T): T | null => (raw[key] === null || raw[key] === undefined ? null : read())

const SMALLEST_PRICE = 0.0001

const price = (raw: Raw, key: string, label: string) =>
  numberIn(raw, key, label, { min: SMALLEST_PRICE, max: LIMITS.price, decimals: LIMITS.priceDecimals })

const amount = (raw: Raw, key: string, label: string, min: number = -LIMITS.amount) =>
  numberIn(raw, key, label, { min, max: LIMITS.amount, decimals: LIMITS.amountDecimals })

const integer = (raw: Raw, key: string, label: string, max: number) => numberIn(raw, key, label, { min: 1, max, decimals: 0 })

function text(raw: Raw, key: string, label: string, max: number): string {
  const value = raw[key] ?? ''
  if (typeof value !== 'string') return fail(label, '文字列ではありません')
  if (value.length > max) return fail(label, `${max}文字以内にしてください`)
  return value
}

const dateTime = (raw: Raw, key: string, label: string): string => {
  const value = raw[key]
  return isJstDateTime(value) ? value : fail(label, '日時の形式が正しくありません')
}

const timestamp = (raw: Raw, key: string, label: string): string => {
  const value = raw[key]
  return isTimestamp(value) ? value : fail(label, '時刻の形式が正しくありません')
}

const id = (raw: Raw, key: string, label: string): string => {
  const value = raw[key]
  return typeof value === 'string' && /^[\w.:-]{1,100}$/.test(value) ? value : fail(label, 'IDの形式が正しくありません')
}

const object = (value: unknown, label: string): Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Raw) : fail(label, 'データの形式が正しくありません')

export function parseTradeInput(value: unknown): TradeInput {
  const raw = object(value, '取引')
  const code = raw.code
  if (typeof code !== 'string' || !CODE_PATTERN.test(code)) return fail('銘柄コード', '4〜5桁の英数字ではありません')
  if (raw.side !== 'long' && raw.side !== 'short') return fail('売買区分', '買建・売建のどちらでもありません')
  return {
    entryAt: dateTime(raw, 'entryAt', 'エントリー日時'),
    code,
    name: text(raw, 'name', '銘柄名', LIMITS.shortText),
    side: raw.side,
    entryPrice: price(raw, 'entryPrice', 'エントリー価格'),
    stopPrice: price(raw, 'stopPrice', '損切り価格'),
    targetPrice: orNull(raw, 'targetPrice', () => price(raw, 'targetPrice', '想定利確価格')),
    qty: integer(raw, 'qty', '株数', LIMITS.qty),
    maxHoldDays: orNull(raw, 'maxHoldDays', () => integer(raw, 'maxHoldDays', '最大保有日数', LIMITS.holdDays)),
    reason: text(raw, 'reason', 'エントリー理由', LIMITS.longText),
    expectedMove: text(raw, 'expectedMove', '想定値動き', LIMITS.longText),
    invalidation: text(raw, 'invalidation', '無効化条件', LIMITS.longText),
    confidence: orNull(raw, 'confidence', () => integer(raw, 'confidence', '確信度', 5)),
    riskLimit: amount(raw, 'riskLimit', '損失上限', 0),
    riskOverReason: text(raw, 'riskOverReason', '上限超過の理由', LIMITS.longText),
  }
}

function parseCostDetail(value: unknown): CostDetail {
  const raw = object(value, 'コスト内訳')
  return {
    fee: amount(raw, 'fee', '手数料'),
    interest: amount(raw, 'interest', '金利'),
    stockLoan: amount(raw, 'stockLoan', '貸株料'),
    other: amount(raw, 'other', 'その他のコスト'),
  }
}

export function parseExitInput(value: unknown): ExitInput {
  const raw = object(value, '決済')
  const mode = raw.excursionMode
  if (mode !== 'price' && mode !== 'amount') return fail('MFE・MAEの入力方法', '価格・金額のどちらでもありません')
  const excursion = (key: 'mfe' | 'mae', label: string) =>
    orNull(raw, key, () => (mode === 'price' ? price(raw, key, label) : amount(raw, key, label, 0)))
  const cost = amount(raw, 'cost', 'コスト')
  const costDetail = orNull(raw, 'costDetail', () => parseCostDetail(raw.costDetail))
  if (costDetail && !D(costDetail.fee).plus(costDetail.interest).plus(costDetail.stockLoan).plus(costDetail.other).eq(cost)) {
    return fail('コスト', '内訳の合計と一致しません')
  }
  const ruleOk = raw.ruleOk ?? null
  if (ruleOk !== null && typeof ruleOk !== 'boolean') return fail('ルール遵守', '判定の形式が正しくありません')
  return {
    exitAt: dateTime(raw, 'exitAt', '決済日時'),
    price: price(raw, 'price', '決済価格'),
    qty: integer(raw, 'qty', '決済株数', LIMITS.qty),
    cost,
    costDetail,
    excursionMode: mode,
    mfe: excursion('mfe', 'MFE'),
    mae: excursion('mae', 'MAE'),
    outcome: text(raw, 'outcome', '予想結果', LIMITS.shortText),
    basis: text(raw, 'basis', '根拠評価', LIMITS.shortText),
    retry: text(raw, 'retry', '再試行判断', LIMITS.shortText),
    rule: text(raw, 'rule', 'ルール遵守', LIMITS.shortText),
    ruleOk,
    memo: text(raw, 'memo', '振り返りメモ', LIMITS.longText),
  }
}

const parseMeta = (raw: Raw) => ({
  id: id(raw, 'id', '取引ID'),
  createdAt: timestamp(raw, 'createdAt', '登録日時'),
  updatedAt: timestamp(raw, 'updatedAt', '更新日時'),
  editedAt: orNull(raw, 'editedAt', () => timestamp(raw, 'editedAt', '修正日時')),
})

/** 未知の項目は取り込まず、定義済みの項目だけを持つ値を返す */
export function parseTrade(value: unknown): Trade {
  const raw = object(value, '取引')
  return {
    ...parseTradeInput(raw),
    ...parseMeta(raw),
    importedFrom: orNull(raw, 'importedFrom', () => text(raw, 'importedFrom', '取り込み元', 500)),
  }
}

export function parseExit(value: unknown): Exit {
  const raw = object(value, '決済')
  return { ...parseExitInput(raw), ...parseMeta(raw), tradeId: id(raw, 'tradeId', '取引ID') }
}

/** 取引と決済の組み合わせとして矛盾がないことを確認する */
export function assertConsistent({ trade, exits }: TradeBundle): void {
  const label = `${trade.code} ${trade.name}`.trim()
  let closed = 0
  for (const exit of exits) {
    if (exit.tradeId !== trade.id) fail(label, '決済データが別の取引を参照しています')
    // Excelなど日付だけの記録もあるため、日付単位で前後関係を確認する
    if (jstDate(exit.exitAt) < jstDate(trade.entryAt)) fail(label, '決済日がエントリー日より前です')
    closed += exit.qty
  }
  if (closed > trade.qty) fail(label, `決済株数の合計（${closed}株）が建株数（${trade.qty}株）を超えています`)
}
