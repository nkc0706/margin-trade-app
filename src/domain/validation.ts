import { isStopOnLossSide, exitMetrics, excursionAmount, planMetrics } from './calc.ts'
import type { ExitMetrics } from './calc.ts'
import { isTradingDay } from './calendar.ts'
import type { ChoiceLists } from './choices.ts'
import { ruleOkOf } from './choices.ts'
import { formatDate, inputToJst, jstDate, jstToInput, nowInput } from './dates.ts'
import { D, divide, formatCount, formatYen, parseNumberText } from './numbers.ts'
import { CODE_PATTERN, LIMITS, normalizeCode } from './records.ts'
import type { CostDetail, ExcursionMode, Exit, ExitInput, Side, Trade, TradeInput } from './types.ts'
import { SIDE_LABEL } from './types.ts'

/*
 * 画面の入力（文字列）を検証して保存用の値へ変換する。
 *  - errors   … 直すまで登録できない
 *  - warnings … 注意を促すが、確認のうえで登録できる
 *  - missing  … 任意だが空欄の項目。登録前の確認画面で知らせる
 */

export type FieldErrors<Form> = Partial<Record<keyof Form, string>>

export interface Warning {
  tone: 'danger' | 'notice'
  text: string
}

// ---------------------------------------------------------------- 新規取引

export interface EntryForm {
  entryAt: string
  code: string
  name: string
  side: Side | ''
  entryPrice: string
  stopPrice: string
  targetPrice: string
  qty: string
  maxHoldDays: string
  reason: string
  expectedMove: string
  invalidation: string
  confidence: string
  riskOverReason: string
}

export const ENTRY_LABEL: Record<keyof EntryForm, string> = {
  entryAt: 'エントリー日時',
  code: '銘柄コード',
  name: '銘柄名',
  side: '売買区分',
  entryPrice: 'エントリー価格',
  stopPrice: '損切り価格',
  targetPrice: '想定利確価格',
  qty: '株数',
  maxHoldDays: '最大保有日数',
  reason: 'エントリー理由',
  expectedMove: '想定値動き',
  invalidation: '無効化条件',
  confidence: '確信度',
  riskOverReason: '上限超過の理由',
}

export const emptyEntryForm = (now = Date.now()): EntryForm => ({
  entryAt: nowInput(now),
  code: '',
  name: '',
  side: '',
  entryPrice: '',
  stopPrice: '',
  targetPrice: '',
  qty: '',
  maxHoldDays: '',
  reason: '',
  expectedMove: '',
  invalidation: '',
  confidence: '',
  riskOverReason: '',
})

/** 日時は自動で入るため、それ以外に入力があるかどうかで判断する */
export const isEntryFormBlank = ({ entryAt: _, ...rest }: EntryForm): boolean => Object.values(rest).every((v) => v.trim() === '')

const textOf = (value: number | null): string => (value === null ? '' : D(value).toFixed())

export const entryFormOf = (trade: TradeInput): EntryForm => ({
  entryAt: jstToInput(trade.entryAt),
  code: trade.code,
  name: trade.name,
  side: trade.side,
  entryPrice: textOf(trade.entryPrice),
  stopPrice: textOf(trade.stopPrice),
  targetPrice: textOf(trade.targetPrice),
  qty: textOf(trade.qty),
  maxHoldDays: textOf(trade.maxHoldDays),
  reason: trade.reason,
  expectedMove: trade.expectedMove,
  invalidation: trade.invalidation,
  confidence: textOf(trade.confidence),
  riskOverReason: trade.riskOverReason,
})

interface NumberRule {
  required: boolean
  min: number
  max: number
  decimals: number
  unit: string
}

const PRICE: NumberRule = { required: true, min: 0.0001, max: LIMITS.price, decimals: LIMITS.priceDecimals, unit: '円' }
const QTY: NumberRule = { required: true, min: 1, max: LIMITS.qty, decimals: 0, unit: '株' }
const AMOUNT: NumberRule = { required: false, min: -LIMITS.amount, max: LIMITS.amount, decimals: LIMITS.amountDecimals, unit: '円' }

type NumberResult = { value: number | null; error?: string }

export function readNumber(text: string, rule: NumberRule): NumberResult {
  const parsed = parseNumberText(text)
  if (parsed.kind === 'empty') return rule.required ? { value: null, error: '入力してください' } : { value: null }
  if (parsed.kind === 'invalid') return { value: null, error: '数字で入力してください' }
  const { value, decimals } = parsed
  if (value < rule.min) {
    return { value: null, error: rule.min > 0 && value <= 0 ? '0より大きい値を入力してください' : '値が小さすぎます' }
  }
  if (value > rule.max) return { value: null, error: `${formatCount(rule.max)}${rule.unit}以下で入力してください` }
  if (decimals > rule.decimals) {
    return { value: null, error: rule.decimals === 0 ? '整数で入力してください' : `小数点以下は${rule.decimals}桁までです` }
  }
  return { value }
}

/** 桁の打ち間違いを見つけるための目安 */
const isFarFrom = (base: number, price: number) => {
  const ratio = divide(price, base)
  return ratio !== null && (ratio > 2 || ratio < 0.5)
}

export interface EntryCheck {
  input: TradeInput | null
  errors: FieldErrors<EntryForm>
  warnings: Warning[]
  missing: string[]
  /** 価格と株数がそろった項目から順に計算するリスク表示用の値 */
  risk: {
    riskPerShare: number | null
    plannedLoss: number | null
    plannedProfit: number | null
    plannedRR: number | null
  }
  overLimit: boolean
}

export interface EntryCheckOptions {
  riskLimit: number
  now?: number
  /** 修正時のみ。決済済みの内容と矛盾する変更を防ぐ */
  existing?: { closedQty: number; firstExitAt: string | null }
}

export function checkEntry(form: EntryForm, options: EntryCheckOptions): EntryCheck {
  const errors: FieldErrors<EntryForm> = {}
  const warnings: Warning[] = []
  const danger = (text: string) => warnings.push({ tone: 'danger', text })
  const notice = (text: string) => warnings.push({ tone: 'notice', text })
  const number = (key: 'entryPrice' | 'stopPrice' | 'targetPrice' | 'qty' | 'maxHoldDays' | 'confidence', rule: NumberRule) => {
    const { value, error } = readNumber(form[key], rule)
    if (error) errors[key] = error
    return value
  }

  const entryAt = inputToJst(form.entryAt)
  if (form.entryAt === '') errors.entryAt = '入力してください'
  else if (!entryAt) errors.entryAt = '正しい日時を入力してください'

  const code = normalizeCode(form.code)
  if (code === '') errors.code = '入力してください'
  else if (!CODE_PATTERN.test(code)) errors.code = '4〜5桁の英数字で入力してください'

  const name = form.name.trim()
  if (name === '') errors.name = '入力してください'
  else if (name.length > LIMITS.shortText) errors.name = `${LIMITS.shortText}文字以内にしてください`

  if (form.side === '') errors.side = '買建・売建を選んでください'

  const entryPrice = number('entryPrice', PRICE)
  const stopPrice = number('stopPrice', PRICE)
  const targetPrice = number('targetPrice', { ...PRICE, required: false })
  const qty = number('qty', QTY)
  const maxHoldDays = number('maxHoldDays', { required: false, min: 1, max: LIMITS.holdDays, decimals: 0, unit: '日' })
  const confidence = number('confidence', { required: false, min: 1, max: 5, decimals: 0, unit: '' })

  for (const key of ['reason', 'expectedMove', 'invalidation', 'riskOverReason'] as const) {
    if (form[key].length > LIMITS.longText) errors[key] = `${formatCount(LIMITS.longText)}文字以内にしてください`
  }

  if (options.existing && qty !== null && qty < options.existing.closedQty) {
    errors.qty = `決済済みの${formatCount(options.existing.closedQty)}株より少なくできません`
  }
  if (options.existing?.firstExitAt && entryAt && jstDate(entryAt) > jstDate(options.existing.firstExitAt)) {
    errors.entryAt = '登録済みの決済日より後にはできません'
  }

  const side = form.side
  const risk: EntryCheck['risk'] = { riskPerShare: null, plannedLoss: null, plannedProfit: null, plannedRR: null }
  if (entryPrice !== null && stopPrice !== null) {
    const plan = planMetrics({ side: side || 'long', entryPrice, stopPrice, targetPrice: side ? targetPrice : null, qty: qty ?? 0 })
    risk.riskPerShare = plan.riskPerShare
    risk.plannedRR = plan.plannedRR
    if (qty !== null) {
      risk.plannedLoss = plan.plannedLoss
      risk.plannedProfit = plan.plannedProfit
    }
    if (plan.riskPerShare === 0) {
      danger('損切り価格がエントリー価格と同じです。1株あたりリスクが0円になるため、予定RRと実現Rは計算できません。')
    } else if (side && !isStopOnLossSide(side, entryPrice, stopPrice)) {
      danger(
        side === 'long'
          ? '買建なのに損切り価格がエントリー価格より上です。売買区分と価格を確認してください。'
          : '売建なのに損切り価格がエントリー価格より下です。売買区分と価格を確認してください。',
      )
    }
    if (plan.rewardPerShare !== null && plan.rewardPerShare <= 0) {
      danger(
        `${SIDE_LABEL[side as Side]}なのに想定利確価格が利益の出る側にありません。予定RRは計算できません。`,
      )
    }
  }

  const overLimit = risk.plannedLoss !== null && risk.plannedLoss > options.riskLimit
  if (overLimit) danger(`予定損失 ${formatYen(risk.plannedLoss!)} が上限 ${formatYen(options.riskLimit)} を超えています。`)

  if (entryPrice !== null) {
    if (stopPrice !== null && isFarFrom(entryPrice, stopPrice)) notice('損切り価格がエントリー価格と大きく離れています。桁を確認してください。')
    if (targetPrice !== null && isFarFrom(entryPrice, targetPrice)) notice('想定利確価格がエントリー価格と大きく離れています。桁を確認してください。')
  }
  if (qty !== null && qty % 100 !== 0) notice('株数が100株単位ではありません。')
  if (entryAt) {
    if (Date.parse(entryAt) > (options.now ?? Date.now()) + 5 * 60_000) notice('エントリー日時が未来の日時です。')
    if (!isTradingDay(jstDate(entryAt))) notice(`${formatDate(jstDate(entryAt))}は東証の休場日です。日付を確認してください。`)
  }

  const optional: (keyof EntryForm)[] = ['targetPrice', 'maxHoldDays', 'confidence', 'reason', 'expectedMove', 'invalidation']
  if (overLimit) optional.push('riskOverReason')
  const missing = optional.filter((key) => form[key].trim() === '').map((key) => ENTRY_LABEL[key])

  const hasError = Object.keys(errors).length > 0
  const input: TradeInput | null =
    hasError || !entryAt || !side || entryPrice === null || stopPrice === null || qty === null
      ? null
      : {
          entryAt,
          code,
          name,
          side,
          entryPrice,
          stopPrice,
          targetPrice,
          qty,
          maxHoldDays,
          reason: form.reason.trim(),
          expectedMove: form.expectedMove.trim(),
          invalidation: form.invalidation.trim(),
          confidence,
          riskLimit: options.riskLimit,
          riskOverReason: overLimit ? form.riskOverReason.trim() : '',
        }

  return { input, errors, warnings, missing, risk, overLimit }
}

// ---------------------------------------------------------------- 決済

export interface ExitForm {
  exitAt: string
  price: string
  qty: string
  cost: string
  /** true なら内訳の合計をコストとして使う */
  detailed: boolean
  fee: string
  interest: string
  stockLoan: string
  other: string
  excursionMode: ExcursionMode
  mfe: string
  mae: string
  outcome: string
  basis: string
  retry: string
  rule: string
  memo: string
}

export const EXIT_LABEL: Record<keyof ExitForm, string> = {
  exitAt: '決済日時',
  price: '決済価格',
  qty: '決済株数',
  cost: '手数料等のコスト',
  detailed: '内訳入力',
  fee: '手数料',
  interest: '買方金利',
  stockLoan: '貸株料・逆日歩',
  other: 'その他',
  excursionMode: 'MFE・MAEの入力方法',
  mfe: 'MFE',
  mae: 'MAE',
  outcome: '予想結果',
  basis: '根拠評価',
  retry: '再試行判断',
  rule: 'ルール遵守',
  memo: '振り返りメモ',
}

export const COST_DETAIL_KEYS = ['fee', 'interest', 'stockLoan', 'other'] as const

export const emptyExitForm = (remainingQty: number, excursionMode: ExcursionMode, now = Date.now()): ExitForm => ({
  exitAt: nowInput(now),
  price: '',
  qty: String(remainingQty),
  cost: '',
  detailed: false,
  fee: '',
  interest: '',
  stockLoan: '',
  other: '',
  excursionMode,
  mfe: '',
  mae: '',
  outcome: '',
  basis: '',
  retry: '',
  rule: '',
  memo: '',
})

/** 自動で入る日時・株数・入力方法を除いて、何か入力されているか */
export const isExitFormBlank = (form: ExitForm): boolean => {
  const { exitAt: _at, qty: _qty, detailed: _detailed, excursionMode: _mode, ...rest } = form
  return Object.values(rest).every((v) => v.trim() === '')
}

export const exitFormOf = (exit: ExitInput): ExitForm => ({
  exitAt: jstToInput(exit.exitAt),
  price: textOf(exit.price),
  qty: textOf(exit.qty),
  cost: textOf(exit.cost),
  detailed: exit.costDetail !== null,
  fee: textOf(exit.costDetail?.fee || null),
  interest: textOf(exit.costDetail?.interest || null),
  stockLoan: textOf(exit.costDetail?.stockLoan || null),
  other: textOf(exit.costDetail?.other || null),
  excursionMode: exit.excursionMode,
  mfe: textOf(exit.mfe),
  mae: textOf(exit.mae),
  outcome: exit.outcome,
  basis: exit.basis,
  retry: exit.retry,
  rule: exit.rule,
  memo: exit.memo,
})

export interface ExitCheck {
  input: ExitInput | null
  errors: FieldErrors<ExitForm>
  warnings: Warning[]
  missing: string[]
  /** 価格と株数がそろった時点で計算する損益の見込み */
  preview: ExitMetrics | null
  cost: number
}

export interface ExitCheckOptions {
  trade: Pick<Trade, 'side' | 'entryPrice' | 'stopPrice' | 'entryAt'>
  /** この決済に使える株数（修正時は、その決済自身の株数を含む） */
  availableQty: number
  choices: ChoiceLists
  now?: number
  /** 修正時のみ。選択肢を変えていなければ、記録時の遵守判定を維持する */
  existing?: Pick<Exit, 'rule' | 'ruleOk'>
}

export function checkExit(form: ExitForm, options: ExitCheckOptions): ExitCheck {
  const { trade } = options
  const errors: FieldErrors<ExitForm> = {}
  const warnings: Warning[] = []
  const danger = (text: string) => warnings.push({ tone: 'danger', text })
  const notice = (text: string) => warnings.push({ tone: 'notice', text })
  const number = (key: 'price' | 'qty' | 'cost' | 'fee' | 'interest' | 'stockLoan' | 'other' | 'mfe' | 'mae', rule: NumberRule) => {
    const { value, error } = readNumber(form[key], rule)
    if (error) errors[key] = error
    return value
  }

  const exitAt = inputToJst(form.exitAt)
  if (form.exitAt === '') errors.exitAt = '入力してください'
  else if (!exitAt) errors.exitAt = '正しい日時を入力してください'
  else if (exitAt < trade.entryAt) errors.exitAt = 'エントリー日時より後にしてください'

  const price = number('price', PRICE)
  const qty = number('qty', QTY)
  if (qty !== null && qty > options.availableQty) errors.qty = `未決済は${formatCount(options.availableQty)}株です`

  let cost = 0
  let costDetail: CostDetail | null = null
  if (form.detailed) {
    costDetail = { fee: 0, interest: 0, stockLoan: 0, other: 0 }
    for (const key of COST_DETAIL_KEYS) costDetail[key] = number(key, AMOUNT) ?? 0
    cost = COST_DETAIL_KEYS.reduce((total, key) => total.plus(costDetail![key]), D(0)).toNumber()
  } else {
    cost = number('cost', AMOUNT) ?? 0
  }

  const mode = form.excursionMode
  const excursionRule = mode === 'price' ? { ...PRICE, required: false } : AMOUNT
  const readExcursion = (key: 'mfe' | 'mae') => {
    const value = number(key, excursionRule)
    return value !== null && mode === 'amount' ? Math.abs(value) : value
  }
  const mfe = readExcursion('mfe')
  const mae = readExcursion('mae')

  if (form.memo.length > LIMITS.longText) errors.memo = `${formatCount(LIMITS.longText)}文字以内にしてください`

  let preview: ExitMetrics | null = null
  if (price !== null && qty !== null) {
    preview = exitMetrics(trade, { price, qty, cost, excursionMode: mode, mfe, mae })
    if (preview.riskAmount === 0) danger('損切り価格がエントリー価格と同じ取引のため、実現Rは計算できません。')
    if (isFarFrom(trade.entryPrice, price)) notice('決済価格がエントリー価格と大きく離れています。桁を確認してください。')

    const context = { side: trade.side, entryPrice: trade.entryPrice, qty }
    if (mode === 'price') {
      if (mfe !== null && excursionAmount('mfe', 'price', mfe, context) === 0 && mfe !== trade.entryPrice) {
        notice('MFEの株価がエントリー価格より不利な側です。含み益なし（0円）として計算します。')
      }
      if (mae !== null && excursionAmount('mae', 'price', mae, context) === 0 && mae !== trade.entryPrice) {
        notice('MAEの株価がエントリー価格より有利な側です。含み損なし（0円）として計算します。')
      }
    }
    if (preview.mfeAmount !== null && preview.grossPnl > preview.mfeAmount) {
      notice('MFE（最大の含み益）が今回の決済利益より小さくなっています。')
    }
    if (preview.maeAmount !== null && -preview.grossPnl > preview.maeAmount) {
      notice('MAE（最大の含み損）が今回の決済損失より小さくなっています。')
    }
  }
  if (cost < 0) notice('コストの合計がマイナスです。受け取った金額として損益に加算します。')
  if (exitAt && Date.parse(exitAt) > (options.now ?? Date.now()) + 5 * 60_000) notice('決済日時が未来の日時です。')
  if (exitAt && !isTradingDay(jstDate(exitAt))) notice(`${formatDate(jstDate(exitAt))}は東証の休場日です。日付を確認してください。`)

  const optional: (keyof ExitForm)[] = ['outcome', 'basis', 'retry', 'rule', 'mfe', 'mae', 'memo']
  const missing = optional.filter((key) => String(form[key]).trim() === '').map((key) => EXIT_LABEL[key])

  const keepsRule = options.existing !== undefined && options.existing.rule === form.rule
  const input: ExitInput | null =
    Object.keys(errors).length > 0 || !exitAt || price === null || qty === null
      ? null
      : {
          exitAt,
          price,
          qty,
          cost,
          costDetail,
          excursionMode: mode,
          mfe,
          mae,
          outcome: form.outcome,
          basis: form.basis,
          retry: form.retry,
          rule: form.rule,
          ruleOk: keepsRule ? options.existing!.ruleOk : ruleOkOf(form.rule, options.choices),
          memo: form.memo.trim(),
        }

  return { input, errors, warnings, missing, preview, cost }
}
