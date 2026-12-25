import type { RefObject } from 'react'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { maxQtyWithinLimit } from '../domain/calc.ts'
import type { HoldingMode } from '../domain/calendar.ts'
import { holdingDeadline } from '../domain/calendar.ts'
import { formatShortDate, inputToJst, jstDate, nowInput } from '../domain/dates.ts'
import { D, divide, formatCount, formatFixed, formatPrice, formatYen, parseNumberText } from '../domain/numbers.ts'
import { normalizeCode } from '../domain/records.ts'
import { findSymbolName, recentSymbols } from '../domain/symbols.ts'
import type { Trade } from '../domain/types.ts'
import type { EntryCheck, EntryForm } from '../domain/validation.ts'
import { ENTRY_LABEL } from '../domain/validation.ts'
import { Card, FoldedTextArea, formatRatio, NumberField, Segmented, TextArea, TextField } from './components.tsx'
import { Warnings } from './formSupport.tsx'

const numberOf = (text: string) => {
  const parsed = parseNumberText(text)
  return parsed.kind === 'ok' ? parsed.value : null
}

/** エントリー価格からの値幅と割合（例: -20円・-0.87%） */
function distanceHint(entry: string, target: string): string | undefined {
  const from = numberOf(entry)
  const to = numberOf(target)
  if (from === null || to === null || from <= 0) return undefined
  const diff = D(to).minus(from).toNumber()
  const rate = divide(D(diff).times(100), from)
  return `${diff > 0 ? '+' : ''}${formatPrice(diff)}円・${formatFixed(rate ?? 0, 2, { signed: true })}%`
}

interface EntryFieldsProps {
  form: EntryForm
  update: (patch: Partial<EntryForm>) => void
  check: EntryCheck
  riskLimit: number
  holdingMode: HoldingMode
  /** 新しい順。銘柄の候補に使う */
  trades: Trade[]
  errorOf: (key: keyof EntryForm) => string | undefined
  leave: (key: keyof EntryForm) => () => void
}

function CodeField({ form, update, trades, errorOf, leave }: Pick<EntryFieldsProps, 'form' | 'update' | 'trades' | 'errorOf' | 'leave'>) {
  const ref: RefObject<HTMLInputElement | null> = useRef(null)
  const [letters, setLetters] = useState(false)

  const change = (code: string) => {
    // 名前を手で直していなければ、コードに合わせて自動で入れ替える
    const automatic = form.name === '' || form.name === findSymbolName(normalizeCode(form.code), trades)
    update(automatic ? { code, name: findSymbolName(normalizeCode(code), trades) ?? '' } : { code })
  }
  const toggleKeyboard = () => {
    flushSync(() => setLetters(!letters))
    // iOSは入力欄に入り直したときにキーボードの種類を切り替える
    ref.current?.blur()
    ref.current?.focus()
  }

  return (
    <TextField
      ref={ref}
      label={ENTRY_LABEL.code}
      required
      value={form.code}
      onChange={change}
      onBlur={leave('code')}
      error={errorOf('code')}
      inputMode={letters ? 'text' : 'numeric'}
      autoCapitalize="characters"
      maxLength={12}
      placeholder={letters ? '285A' : '7203'}
      className="input-number"
      action={
        // 285A のような英字入りコードは数字キーボードでは入力できない
        <button type="button" className="field-action" onClick={toggleKeyboard}>
          {letters ? '数字で入力' : '英字を入力'}
        </button>
      }
    />
  )
}

/** 新規入力と修正で共通の入力項目（基本情報 → エントリー計画 → リスク確認） */
export function EntryFields(props: EntryFieldsProps) {
  const { form, update, check, riskLimit, holdingMode, trades, errorOf, leave } = props
  const recent = recentSymbols(trades, 8)
  const entryAt = inputToJst(form.entryAt)
  const holdDays = numberOf(form.maxHoldDays)
  const deadline =
    entryAt && holdDays !== null && Number.isInteger(holdDays) && holdDays >= 1 && holdDays <= 3650
      ? holdingDeadline(jstDate(entryAt), holdDays, holdingMode)
      : null

  const field = (key: keyof EntryForm) => ({
    label: ENTRY_LABEL[key],
    value: form[key],
    onChange: (value: string) => update({ [key]: value }),
    onBlur: leave(key),
    error: errorOf(key),
  })

  return (
    <>
      <Card title="基本情報" step={1}>
        <div className="fields">
          <TextField
            {...field('entryAt')}
            type="datetime-local"
            required
            action={
              <button type="button" className="field-action" onClick={() => update({ entryAt: nowInput() })}>
                現在時刻にする
              </button>
            }
          />
          {recent.length > 0 && (
            <div className="chip-row" role="group" aria-label="最近取引した銘柄から選ぶ">
              {recent.map((symbol) => (
                <button key={symbol.code} type="button" className="chip-button" onClick={() => update(symbol)}>
                  {symbol.code} {symbol.name}
                </button>
              ))}
            </div>
          )}
          <CodeField {...{ form, update, trades, errorOf, leave }} />
          <TextField {...field('name')} required maxLength={60} placeholder="トヨタ自動車" />
          <Segmented
            label={ENTRY_LABEL.side}
            required
            options={[
              { value: 'long', label: '買建' },
              { value: 'short', label: '売建', tone: 'short' },
            ]}
            value={form.side}
            onChange={(side) => update({ side })}
            error={errorOf('side')}
          />
        </div>
      </Card>

      <Card title="エントリー計画" step={2}>
        <div className="fields">
          <NumberField {...field('entryPrice')} required unit="円" />
          <div className="fields-2">
            <NumberField {...field('stopPrice')} required unit="円" hint={distanceHint(form.entryPrice, form.stopPrice)} />
            <NumberField {...field('targetPrice')} unit="円" hint={distanceHint(form.entryPrice, form.targetPrice)} />
          </div>
          <NumberField {...field('qty')} required integer unit="株" step={100} />
          <NumberField
            {...field('maxHoldDays')}
            integer
            unit="日"
            step={1}
            hint={
              deadline
                ? `期限は ${formatShortDate(deadline)}（${holdingMode === 'business' ? '営業日' : '暦日'}・当日を1日目）`
                : `${holdingMode === 'business' ? '営業日' : '暦日'}で数えます`
            }
          />
          <Segmented
            label={ENTRY_LABEL.confidence}
            hint="1＝低い　5＝高い"
            options={['1', '2', '3', '4', '5'].map((value) => ({ value, label: value }))}
            value={form.confidence}
            onChange={(confidence) => update({ confidence })}
            error={errorOf('confidence')}
            clearable
          />
          <div className="stack-tight">
            <FoldedTextArea {...field('reason')} placeholder="チャートの形、材料、需給など" />
            <FoldedTextArea {...field('expectedMove')} placeholder="どこまで、どのくらいの期間で動くと考えるか" />
            <FoldedTextArea {...field('invalidation')} placeholder="何が起きたら根拠が崩れたと判断するか" />
          </div>
        </div>
      </Card>

      <RiskCard {...{ form, update, check, riskLimit, errorOf }} />
    </>
  )
}

function RiskCard({ form, update, check, riskLimit, errorOf }: Pick<EntryFieldsProps, 'form' | 'update' | 'check' | 'riskLimit' | 'errorOf'>) {
  const { risk, overLimit, warnings } = check
  const usage = risk.plannedLoss === null ? null : divide(risk.plannedLoss, riskLimit)
  const suggested = risk.riskPerShare === null ? null : maxQtyWithinLimit(risk.riskPerShare, riskLimit)

  return (
    <Card title="リスク確認" step={3} danger={overLimit}>
      <div className="stack">
        <div aria-live="polite">
          <div className="field-head">
            <span className="field-label">予定損失</span>
            <span className="caption num">上限 {formatYen(riskLimit)}</span>
          </div>
          {risk.plannedLoss === null ? (
            <p className="caption" style={{ margin: '4px 0 10px' }}>
              エントリー価格・損切り価格・株数を入れると計算します
            </p>
          ) : (
            <p className={`hero-value ${overLimit ? 'loss' : ''}`}>{formatYen(risk.plannedLoss)}</p>
          )}
          <div className="meter" data-over={overLimit ? '' : undefined} style={{ marginTop: 6 }}>
            <div style={{ width: `${Math.min(100, (usage ?? 0) * 100)}%` }} />
          </div>
          {risk.plannedLoss !== null && !overLimit && (
            <p className="caption" style={{ marginTop: 4 }}>
              上限まで残り {formatYen(riskLimit - risk.plannedLoss)}
            </p>
          )}
        </div>

        <dl className="position-grid" style={{ marginTop: 0 }}>
          <div>
            <dt>1株リスク</dt>
            <dd>{risk.riskPerShare === null ? '—' : `${formatPrice(risk.riskPerShare)}円`}</dd>
          </div>
          <div>
            <dt>予定利益</dt>
            <dd>{risk.plannedProfit === null ? '—' : formatYen(risk.plannedProfit)}</dd>
          </div>
          <div>
            <dt>予定RR</dt>
            <dd>{formatRatio(risk.plannedRR)}</dd>
          </div>
        </dl>

        {suggested !== null &&
          (suggested > 0 ? (
            <div className="field-head">
              <span className="caption">上限に収まる最大株数は {formatCount(suggested)}株</span>
              {numberOf(form.qty) !== suggested && (
                <button type="button" className="field-action" onClick={() => update({ qty: String(suggested) })}>
                  この株数にする
                </button>
              )}
            </div>
          ) : (
            <p className="caption">この損切り幅では、100株でも上限を超えます</p>
          ))}

        <Warnings warnings={warnings} />

        {overLimit && (
          <TextArea
            label={ENTRY_LABEL.riskOverReason}
            hint="登録はできます。後で振り返れるよう理由を残しておきましょう"
            value={form.riskOverReason}
            onChange={(riskOverReason) => update({ riskOverReason })}
            error={errorOf('riskOverReason')}
          />
        )}
      </div>
    </Card>
  )
}
