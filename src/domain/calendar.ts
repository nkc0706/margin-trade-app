import { addDays, diffDays, weekday } from './dates.ts'
import type { JstDate } from './types.ts'

/*
 * 東証の営業日判定。祝日は「国民の祝日に関する法律」の規則から算出するため通信は不要。
 * 振替休日などが今の形になった2007年以降に対応する。法改正で祝日が変わった場合は holidaysOf を更新する。
 */

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (year: number, month: number, day: number): JstDate => `${year}-${pad(month)}-${pad(day)}`
const yearOf = (date: JstDate) => Number(date.slice(0, 4))

function nthMonday(year: number, month: number, nth: number): JstDate {
  const first = weekday(ymd(year, month, 1))
  return ymd(year, month, 1 + ((8 - first) % 7) + (nth - 1) * 7)
}

/** 国立天文台の暦要項に基づく近似式（1980〜2099年で有効） */
const equinox = (year: number, base: number) => Math.floor(base + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4))

function holidaysOf(year: number): Set<JstDate> {
  // 東京五輪に伴う2020・2021年だけの移動
  const marine = { 2020: '07-23', 2021: '07-22' }[year]
  const sports = { 2020: '07-24', 2021: '07-23' }[year]
  const mountain = { 2020: '08-10', 2021: '08-08' }[year]

  const named = new Set<JstDate>([
    ymd(year, 1, 1),
    nthMonday(year, 1, 2),
    ymd(year, 2, 11),
    ymd(year, 3, equinox(year, 20.8431)),
    ymd(year, 4, 29),
    ymd(year, 5, 3),
    ymd(year, 5, 4),
    ymd(year, 5, 5),
    marine ? `${year}-${marine}` : nthMonday(year, 7, 3),
    nthMonday(year, 9, 3),
    ymd(year, 9, equinox(year, 23.2488)),
    sports ? `${year}-${sports}` : nthMonday(year, 10, 2),
    ymd(year, 11, 3),
    ymd(year, 11, 23),
  ])
  if (year >= 2016) named.add(mountain ? `${year}-${mountain}` : ymd(year, 8, 11))
  // 天皇誕生日。代替わりのあった2019年にはない
  if (year >= 2020) named.add(ymd(year, 2, 23))
  if (year <= 2018) named.add(ymd(year, 12, 23))
  // 即位の日と即位礼正殿の儀（2019年だけ）
  if (year === 2019) named.add('2019-05-01').add('2019-10-22')

  const days = new Set(named)
  for (const day of named) {
    // 振替休日: 日曜の祝日は、その後の最初の「祝日でない日」へ振り替える
    if (weekday(day) === 0) {
      let substitute = addDays(day, 1)
      while (named.has(substitute)) substitute = addDays(substitute, 1)
      days.add(substitute)
    }
    // 国民の休日: 前日と翌日がどちらも祝日の日
    if (named.has(addDays(day, 2))) days.add(addDays(day, 1))
  }
  return days
}

const isWeekend = (day: number) => day === 0 || day === 6

const closures = new Map<number, Set<JstDate>>()

/** その年の、平日の休場日（祝日と年末年始の12/31〜1/3） */
function closuresOf(year: number): Set<JstDate> {
  let days = closures.get(year)
  if (!days) {
    const all = [...holidaysOf(year), ymd(year, 12, 31), ymd(year, 1, 2), ymd(year, 1, 3)]
    days = new Set(all.filter((date) => !isWeekend(weekday(date))))
    closures.set(year, days)
  }
  return days
}

export const isTradingDay = (date: JstDate): boolean => !isWeekend(weekday(date)) && !closuresOf(yearOf(date)).has(date)

/** from から to まで（両端を含む）の営業日数。長い期間でも速いよう、週と年の単位で数える */
function countTradingDays(from: JstDate, to: JstDate): number {
  const span = diffDays(from, to) + 1
  let count = Math.floor(span / 7) * 5
  for (let i = 0; i < span % 7; i++) if (!isWeekend((weekday(from) + i) % 7)) count++
  for (let year = yearOf(from); year <= yearOf(to); year++) {
    for (const date of closuresOf(year)) if (date >= from && date <= to) count--
  }
  return count
}

/** 保有日数の数え方。business=営業日 / calendar=暦日。どちらもエントリー当日を1日目とする */
export type HoldingMode = 'business' | 'calendar'

/** エントリー当日を1日目とした保有日数 */
export function holdingDays(entry: JstDate, until: JstDate, mode: HoldingMode): number {
  if (until < entry) return 0
  return mode === 'calendar' ? diffDays(entry, until) + 1 : Math.max(1, countTradingDays(entry, until))
}

/** 最大保有日数に達する日（この日のうちに決済する） */
export function holdingDeadline(entry: JstDate, maxDays: number, mode: HoldingMode): JstDate {
  if (mode === 'calendar') return addDays(entry, maxDays - 1)
  // 営業日は1年に240日以上あるので、暦日で2倍と1か月先までには必ず達する
  let low = 0
  let high = maxDays * 2 + 31
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (countTradingDays(entry, addDays(entry, middle)) >= maxDays) high = middle
    else low = middle + 1
  }
  return addDays(entry, low)
}
