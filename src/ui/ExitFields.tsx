import type { ExitMetrics } from '../domain/calc.ts'
import type { ChoiceKey, ChoiceLists } from '../domain/choices.ts'
import { CHOICE_KEYS } from '../domain/choices.ts'
import { nowInput } from '../domain/dates.ts'
import { D, formatCount, formatR, formatYen } from '../domain/numbers.ts'
import type { ExitCheck, ExitForm } from '../domain/validation.ts'
import { COST_DETAIL_KEYS, EXIT_LABEL } from '../domain/validation.ts'
import { Card, Checkbox, FoldedTextArea, NumberField, Pnl, RValue, Segmented, Stat, TextField } from './components.tsx'
import { Warnings } from './formSupport.tsx'

interface ExitFieldsProps {
  form: ExitForm
  update: (patch: Partial<ExitForm>) => void
  check: ExitCheck
  /** この決済に使える株数 */
  availableQty: number
  choices: ChoiceLists
  errorOf: (key: keyof ExitForm) => string | undefined
  leave: (key: keyof ExitForm) => () => void
}

type NumberKey = 'price' | 'qty' | 'cost' | (typeof COST_DETAIL_KEYS)[number] | 'mfe' | 'mae'

/** iPhoneの数字キーボードにはマイナスが無いため、受取（配当落調整金など）はボタンで切り替える */
const flipSign = (text: string) => (text.startsWith('-') ? text.slice(1) : `-${text}`)

const excursionHint = (metrics: ExitMetrics | null, kind: 'mfe' | 'mae') => {
  const amount = kind === 'mfe' ? metrics?.mfeAmount : metrics?.maeAmount
  const r = kind === 'mfe' ? metrics?.mfeR : metrics?.maeR
  if (amount == null) return undefined
  const signed = kind === 'mfe' ? amount : -amount
  return `${formatYen(signed, { signed: true })}${r == null ? '' : `・${formatR(r)}`}`
}

/** 選択肢の一覧に無い値（過去に使っていた選択肢や取り込んだ値）も、選択済みとして表示する */
const optionsOf = (choices: ChoiceLists, key: ChoiceKey, current: string) => {
  const labels = choices[key].map((c) => c.label)
  return (current === '' || labels.includes(current) ? labels : [...labels, current]).map((label) => ({ value: label, label }))
}

/** 決済の登録と修正で共通の入力項目 */
export function ExitFields({ form, update, check, availableQty, choices, errorOf, leave }: ExitFieldsProps) {
  const { preview } = check
  const half = Math.floor(availableQty / 200) * 100
  const byPrice = form.excursionMode === 'price'

  const number = (key: NumberKey, label = EXIT_LABEL[key]) => ({
    label,
    value: form[key],
    onChange: (value: string) => update({ [key]: value }),
    onBlur: leave(key),
    error: errorOf(key),
  })
  const cost = (key: 'cost' | (typeof COST_DETAIL_KEYS)[number]) => (
    <NumberField
      key={key}
      {...number(key)}
      unit="円"
      action={
        form[key] !== '' && (
          <button type="button" className="field-action" onClick={() => update({ [key]: flipSign(form[key]) })}>
            {form[key].startsWith('-') ? '支払いにする' : '受取にする'}
          </button>
        )
      }
    />
  )

  return (
    <>
      <Card title="決済内容">
        <div className="fields">
          <TextField
            label={EXIT_LABEL.exitAt}
            type="datetime-local"
            required
            value={form.exitAt}
            onChange={(exitAt) => update({ exitAt })}
            onBlur={leave('exitAt')}
            error={errorOf('exitAt')}
            action={
              <button type="button" className="field-action" onClick={() => update({ exitAt: nowInput() })}>
                現在時刻にする
              </button>
            }
          />
          <NumberField {...number('price')} required unit="円" />
          <div className="stack-tight">
            <NumberField {...number('qty')} required integer unit="株" step={100} hint={`未決済 ${formatCount(availableQty)}株`} />
            <div className="chip-row" role="group" aria-label="決済する株数を選ぶ">
              <button type="button" className="chip-button" onClick={() => update({ qty: String(availableQty) })}>
                全株 {formatCount(availableQty)}
              </button>
              {half > 0 && (
                <button type="button" className="chip-button" onClick={() => update({ qty: String(half) })}>
                  半分 {formatCount(half)}
                </button>
              )}
            </div>
          </div>

          {!form.detailed && cost('cost')}
          <Checkbox checked={form.detailed} onChange={(detailed) => update({ detailed })}>
            コストを内訳で入力する（手数料・金利・貸株料など）
          </Checkbox>
          {form.detailed && (
            <>
              <div className="fields-2">{COST_DETAIL_KEYS.map(cost)}</div>
              <p className="caption">
                コスト合計 <strong className="num">{formatYen(check.cost)}</strong>
              </p>
            </>
          )}

          <dl className="stats" aria-live="polite">
            <Stat label="実現損益" note="コスト差引後">
              <Pnl value={preview?.pnl ?? null} />
            </Stat>
            <Stat label="実現R">
              <RValue value={preview?.r ?? null} />
            </Stat>
          </dl>
          <Warnings warnings={check.warnings} />
        </div>
      </Card>

      <Card title="評価">
        <div className="fields">
          {CHOICE_KEYS.map((key) => {
            const options = optionsOf(choices, key, form[key])
            return (
              <Segmented
                key={key}
                label={EXIT_LABEL[key]}
                options={options}
                columns={options.length <= 3 ? options.length : 2}
                value={form[key]}
                onChange={(value) => update({ [key]: value })}
                clearable
                compact
              />
            )
          })}
        </div>
      </Card>

      <Card title="MFE・MAE">
        <div className="fields">
          <Segmented
            label={EXIT_LABEL.excursionMode}
            options={[
              { value: 'price', label: '株価で入力' },
              { value: 'amount', label: '金額で入力' },
            ]}
            value={form.excursionMode}
            // 株価と金額を取り違えたまま保存されないよう、切り替えたら入力し直してもらう
            onChange={(mode) => mode !== '' && mode !== form.excursionMode && update({ excursionMode: mode, mfe: '', mae: '' })}
            compact
          />
          <div className="fields-2">
            <NumberField {...number('mfe', byPrice ? 'MFE 有利側の株価' : 'MFE 最大含み益')} unit="円" hint={excursionHint(preview, 'mfe')} />
            <NumberField {...number('mae', byPrice ? 'MAE 不利側の株価' : 'MAE 最大含み損')} unit="円" hint={excursionHint(preview, 'mae')} />
          </div>
          <p className="caption">
            {byPrice
              ? '保有中に最も有利になった株価と、最も不利になった株価を入力します。'
              : `決済する${form.qty === '' ? '' : ` ${form.qty}株`}分の金額を、プラス・マイナスを付けずに入力します。`}
          </p>
        </div>
      </Card>

      <Card title="振り返り">
        <FoldedTextArea
          label={EXIT_LABEL.memo}
          value={form.memo}
          onChange={(memo) => update({ memo })}
          error={errorOf('memo')}
          placeholder="良かった点、次に変えること"
        />
      </Card>
    </>
  )
}

export const remainingAfter = (availableQty: number, check: ExitCheck): number =>
  D(availableQty).minus(check.input?.qty ?? 0).toNumber()
