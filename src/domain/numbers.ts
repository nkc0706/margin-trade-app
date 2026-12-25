import Big from 'big.js'

Big.DP = 20
Big.RM = Big.roundHalfUp

export type Decimal = Big

/** 金額・価格の計算は必ずこれを通し、2進小数の誤差（0.1+0.2 など）を持ち込まない */
export const D = (value: number | string | Big): Big => new Big(value)

export const sum = (values: Iterable<number>): number => {
  let total = D(0)
  for (const value of values) total = total.plus(value)
  return total.toNumber()
}

/** 分母が0なら null。Infinity や NaN を画面や集計に漏らさない */
export const divide = (numerator: number | Big, denominator: number | Big): number | null => {
  const d = D(denominator)
  return d.eq(0) ? null : D(numerator).div(d).toNumber()
}

export const average = (values: number[]): number | null => (values.length === 0 ? null : divide(sum(values), values.length))

/** 四捨五入（0.5は絶対値の大きい側へ）。-0 は 0 に揃える */
export const roundTo = (value: number, digits: number): number => D(value).round(digits, Big.roundHalfUp).toNumber() || 0

export type ParsedNumber = { kind: 'empty' } | { kind: 'invalid' } | { kind: 'ok'; value: number; decimals: number }

/** 全角数字・桁区切り・単位付きの入力も受け付ける */
export function parseNumberText(text: string): ParsedNumber {
  const s = text
    .normalize('NFKC')
    .replace(/[\s,、]/g, '')
    .replace(/[\u2010-\u2015\u2212\u30fc]/g, '-')
    .replace(/^[¥\\]/, '')
    .replace(/(円|株|日)$/, '')
  if (s === '') return { kind: 'empty' }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return { kind: 'invalid' }
  const value = Number(s)
  if (!Number.isFinite(value)) return { kind: 'invalid' }
  return { kind: 'ok', value: value || 0, decimals: (s.split('.')[1] ?? '').length }
}

const grouped = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 4 })

const withSign = (value: number, text: string, signed: boolean) => {
  if (value < 0) return `-${text}`
  return signed && value > 0 ? `+${text}` : text
}

/** 円未満を四捨五入して表示する（保存値は丸めない） */
export function formatYen(value: number, options: { signed?: boolean } = {}): string {
  const rounded = roundTo(value, 0)
  return `${withSign(rounded, grouped.format(Math.abs(rounded)), options.signed ?? false)}円`
}

export const formatPrice = (value: number): string => grouped.format(value)

export const formatCount = (value: number): string => grouped.format(value)

export function formatFixed(value: number, digits: number, options: { signed?: boolean } = {}): string {
  const rounded = roundTo(value, digits)
  return withSign(rounded, D(Math.abs(rounded)).toFixed(digits), options.signed ?? false)
}

export const formatR = (value: number): string => `${formatFixed(value, 2, { signed: true })}R`

/** 0〜1 の割合を百分率で表示する */
export const formatRate = (value: number): string => `${D(roundTo(D(value).times(100).toNumber(), 1)).toFixed(1)}%`
