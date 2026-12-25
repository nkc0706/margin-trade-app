import { describe, expect, it } from 'vitest'
import { DEFAULT_CHOICES } from '../src/domain/choices.ts'
import type { EntryForm, ExitForm } from '../src/domain/validation.ts'
import { checkEntry, checkExit, emptyEntryForm, emptyExitForm, entryFormOf, exitFormOf, isEntryFormBlank } from '../src/domain/validation.ts'
import { exitInput, trade, tradeInput } from './helpers.ts'

const NOW = Date.parse('2026-12-25T10:00:00+09:00')
const entry = (patch: Partial<EntryForm> = {}): EntryForm => ({ ...entryFormOf(tradeInput()), ...patch })
const check = (form: EntryForm, riskLimit = 2300) => checkEntry(form, { riskLimit, now: NOW })
const textOf = (warnings: { text: string }[]) => warnings.map((w) => w.text).join('\n')

describe('新規取引の検証', () => {
  it('必須項目が空なら登録できない', () => {
    const { input, errors } = check(emptyEntryForm(NOW))
    expect(input).toBeNull()
    expect(Object.keys(errors).sort()).toEqual(['code', 'entryPrice', 'name', 'qty', 'side', 'stopPrice'])
  })

  it('日時の初期値は現在の日本時間', () => {
    const form = emptyEntryForm(NOW)
    expect(form.entryAt).toBe('2026-12-25T10:00')
    expect(isEntryFormBlank(form)).toBe(true)
  })

  it('全角や桁区切りの入力を数値に直し、英字入りの銘柄コードも受け付ける', () => {
    const { input } = check(entry({ code: '２８５ａ', entryPrice: '２，３００', qty: '1,000' }))
    expect(input).toMatchObject({ code: '285A', entryPrice: 2300, qty: 1000 })
  })

  it('損切り価格がエントリー価格と同じなら警告するが、登録はできる', () => {
    const result = check(entry({ stopPrice: '2300' }))
    expect(result.input).not.toBeNull()
    expect(result.risk.plannedRR).toBeNull()
    expect(textOf(result.warnings)).toContain('損切り価格がエントリー価格と同じです')
  })

  it('売買区分と損切り・利確の向きの矛盾を警告する', () => {
    expect(textOf(check(entry({ side: 'short' })).warnings)).toMatch(/売建なのに損切り価格.*下[\s\S]*売建なのに想定利確価格/)
  })

  it('上限を超えても登録でき、理由と当時の上限を記録する', () => {
    const over = check(entry({ qty: '200', riskOverReason: '決算後の値幅を見込む' }))
    expect(over.overLimit).toBe(true)
    expect(textOf(over.warnings)).toContain('予定損失 4,000円 が上限 2,300円 を超えています')
    expect(over.input).toMatchObject({ riskLimit: 2300, riskOverReason: '決算後の値幅を見込む' })
    expect(check(entry({ qty: '100', riskOverReason: '不要' })).input?.riskOverReason).toBe('')
  })

  it('取り込んだ取引の秒は、ほかの項目を直しても消えない', () => {
    const form = { ...entryFormOf(tradeInput({ entryAt: '2026-12-01T09:05:37+09:00' })), reason: '書き直し' }
    expect(check(form).input).toMatchObject({ entryAt: '2026-12-01T09:05:37+09:00', reason: '書き直し' })
  })

  it('決済済みの株数より少なく修正できない', () => {
    const result = checkEntry(entry({ qty: '100' }), { riskLimit: 2300, now: NOW, existing: { closedQty: 200, firstExitAt: '2026-12-02T10:00:00+09:00' } })
    expect(result.errors.qty).toContain('200株')
  })
})

describe('決済の検証', () => {
  const target = trade({ qty: 300 })
  const settle = (patch: Partial<ExitForm>, availableQty = 300) =>
    checkExit({ ...emptyExitForm(availableQty, 'price', NOW), price: '2330', ...patch }, { trade: target, availableQty, choices: DEFAULT_CHOICES, now: NOW })

  it('株数の初期値は未決済の全株', () => {
    expect(settle({}).input?.qty).toBe(300)
  })

  it('未決済を超える株数、エントリーより前の日時は登録できない', () => {
    const { errors } = settle({ qty: '400', exitAt: '2026-12-01T09:00' })
    expect(errors.qty).toBe('未決済は300株です')
    expect(errors.exitAt).toBe('エントリー日時より後にしてください')
  })

  it('コストの内訳を合計して損益から差し引く', () => {
    const result = settle({ qty: '100', detailed: true, fee: '100', interest: '30.5', stockLoan: '', other: '-20' })
    expect(result.input).toMatchObject({ cost: 110.5, costDetail: { fee: 100, interest: 30.5, stockLoan: 0, other: -20 } })
    expect(result.preview?.pnl).toBe(2889.5)
  })

  it('金額入力のMAEはマイナスで入力しても大きさに揃える', () => {
    expect(settle({ qty: '100', excursionMode: 'amount', mfe: '4000', mae: '-500' }).input).toMatchObject({ mfe: 4000, mae: 500 })
  })

  it('修正時に選択肢を変えなければ、記録時の遵守判定を保つ', () => {
    const form = exitFormOf(exitInput({ rule: '旧選択肢', ruleOk: true }))
    const options = { trade: target, availableQty: 300, choices: DEFAULT_CHOICES, now: NOW }
    expect(checkExit(form, { ...options, existing: { rule: '旧選択肢', ruleOk: true } }).input?.ruleOk).toBe(true)
    expect(checkExit({ ...form, rule: '違反' }, { ...options, existing: { rule: '旧選択肢', ruleOk: true } }).input?.ruleOk).toBe(false)
  })
})
