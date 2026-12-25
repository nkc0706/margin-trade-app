import type { JstDate, JstDateTime, Timestamp } from './types.ts'

/*
 * 日時は端末のタイムゾーン設定に関係なく、常に日本時間として扱う。
 * 日本には夏時間がないため、固定オフセット +09:00 で正しく変換できる。
 */

const JST_OFFSET_MS = 9 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const

const shiftToJst = (epochMs: number) => new Date(epochMs + JST_OFFSET_MS).toISOString()

/** `<input type="datetime-local">` 用の現在日時（日本時間） */
export const nowInput = (now = Date.now()): string => shiftToJst(now).slice(0, 16)

export const todayJst = (now = Date.now()): JstDate => shiftToJst(now).slice(0, 10)

export const isValidDate = (date: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const ms = Date.parse(`${date}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date
}

/** 記録として扱う年の範囲。年の打ち間違い（0202年など）をここで止める */
const isPlausibleYear = (date: string) => date >= '2000' && date < '2100'

/** 入力欄の値を保存形式へ変換する。存在しない日時や、記録としてありえない年なら null */
export function inputToJst(value: string): JstDateTime | null {
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?$/.exec(value)
  if (!match || !isValidDate(match[1]!) || !isPlausibleYear(match[1]!)) return null
  return `${match[1]}T${match[2]}:${match[3]}:${match[4] ?? '00'}+09:00`
}

export const isJstDateTime = (value: unknown): value is JstDateTime =>
  typeof value === 'string' && value.endsWith('+09:00') && inputToJst(value.slice(0, 19)) === value

/** 入力欄に表示する値。Excelから取り込んだ取引に秒があれば、ほかの項目を直しても消えないよう残す */
export const jstToInput = (value: JstDateTime): string => (value.slice(16, 19) === ':00' ? value.slice(0, 16) : value.slice(0, 19))

export const jstDate = (value: JstDateTime): JstDate => value.slice(0, 10)

export const jstMonth = (value: JstDateTime): string => value.slice(0, 7)

export const timestampToJst = (value: Timestamp): JstDateTime => `${shiftToJst(Date.parse(value)).slice(0, 19)}+09:00`

export const isTimestamp = (value: unknown): value is Timestamp =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value))

const dateToMs = (date: JstDate) => Date.parse(`${date}T00:00:00Z`)

export const addDays = (date: JstDate, days: number): JstDate =>
  new Date(dateToMs(date) + days * DAY_MS).toISOString().slice(0, 10)

export const diffDays = (from: JstDate, to: JstDate): number => Math.round((dateToMs(to) - dateToMs(from)) / DAY_MS)

/** 0=日曜 … 6=土曜 */
export const weekday = (date: JstDate): number => new Date(dateToMs(date)).getUTCDay()

const slash = (date: JstDate) => date.replaceAll('-', '/')

/** 2026/12/25(金) */
export const formatDate = (date: JstDate): string => `${slash(date)}(${WEEKDAYS[weekday(date)]})`

/** 12/25(金)。今年以外は年も付ける */
export const formatShortDate = (date: JstDate, today = todayJst()): string =>
  date.slice(0, 4) === today.slice(0, 4) ? `${slash(date).slice(5)}(${WEEKDAYS[weekday(date)]})` : formatDate(date)

/** 2026/12/25(金) 09:05 */
export const formatDateTime = (value: JstDateTime): string => `${formatDate(jstDate(value))} ${value.slice(11, 16)}`

export const formatShortDateTime = (value: JstDateTime, today = todayJst()): string =>
  `${formatShortDate(jstDate(value), today)} ${value.slice(11, 16)}`

export const formatTimestamp = (value: Timestamp): string => formatDateTime(timestampToJst(value))

/** 2026年12月 */
export const formatMonth = (month: string): string => `${month.slice(0, 4)}年${Number(month.slice(5, 7))}月`
