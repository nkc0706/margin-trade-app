import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, Info, Minus, Plus, TriangleAlert } from 'lucide-react'
import type { ButtonHTMLAttributes, ComponentProps, ComponentType, ReactNode } from 'react'
import { useId, useState } from 'react'
import { D, formatFixed, formatR, formatYen, parseNumberText, roundTo } from '../domain/numbers.ts'
import type { Side } from '../domain/types.ts'
import { SIDE_LABEL } from '../domain/types.ts'
import { navigate } from './router.ts'

const classes = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'danger-outline' | 'plain' | 'plain-danger'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  block?: boolean
  large?: boolean
}

export function Button({ variant = 'secondary', block, large, className, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={classes('button', `button-${variant}`, block && 'button-block', large && 'button-large', className)}
      {...props}
    />
  )
}

/** 画面の移動。スクロール位置を覚えるため、通常の <a> ではなくこれを使う */
export function Link({ to, onClick, ...props }: ComponentProps<'a'> & { to: string }) {
  return (
    <a
      href={`#${to}`}
      onClick={(event) => {
        onClick?.(event)
        if (event.metaKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        navigate(to)
      }}
      {...props}
    />
  )
}

export function Card({ title, step, action, danger, children }: { title?: string; step?: number; action?: ReactNode; danger?: boolean; children: ReactNode }) {
  const headingId = useId()
  return (
    <section className={classes('card', danger && 'card-danger')} aria-labelledby={title ? headingId : undefined}>
      {title && (
        <div className="card-head">
          <h2 className="card-title" id={headingId}>
            {step !== undefined && <span className="step">{step}</span>}
            {title}
          </h2>
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

const NOTICE_ICON = { info: Info, warn: TriangleAlert, danger: CircleAlert, success: CircleCheck }

export function Notice({ tone = 'info', title, children, live }: { tone?: keyof typeof NOTICE_ICON; title?: string; children?: ReactNode; live?: boolean }) {
  const Icon = NOTICE_ICON[tone]
  return (
    <div className={classes('notice', tone !== 'info' && `notice-${tone}`)} role={live ? 'alert' : undefined}>
      <Icon size={20} aria-hidden />
      <div>
        {title && <p className="notice-title">{title}</p>}
        {children}
      </div>
    </div>
  )
}

export function EmptyState({ icon: Icon, title, children }: { icon: ComponentType<{ size?: number }>; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon size={36} />
      <p>
        <strong>{title}</strong>
      </p>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------- 数値・区分の表示

const toneOf = (value: number, digits = 0) => {
  const rounded = roundTo(value, digits)
  return rounded > 0 ? 'profit' : rounded < 0 ? 'loss' : undefined
}

/** 損益。符号も付けるので、色が見分けにくい環境でも読み取れる。表では bare で「円」を省く */
export function Pnl({ value, bare }: { value: number | null; bare?: boolean }) {
  if (value === null) return <span className="num">—</span>
  const text = formatYen(value, { signed: true })
  return <span className={classes('num', toneOf(value))}>{bare ? text.replace('円', '') : text}</span>
}

export const RValue = ({ value }: { value: number | null }) =>
  value === null ? <span className="num">—</span> : <span className={classes('num', toneOf(value, 2))}>{formatR(value)}</span>

export const formatRatio = (value: number | null, digits = 2): string =>
  value === null ? '—' : value === Number.POSITIVE_INFINITY ? '損失なし' : formatFixed(value, digits)

export const SideBadge = ({ side }: { side: Side }) => <span className={`badge badge-${side}`}>{SIDE_LABEL[side]}</span>

export function Stat({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="stat">
      <dt className="stat-label">{label}</dt>
      <dd className="stat-value">{children}</dd>
      {note && <dd className="stat-note">{note}</dd>}
    </div>
  )
}

export type RowItem = readonly [label: string, value: ReactNode]

/** 値に部品（色付きの損益など）を表示する行を作る */
export const row = (label: string, value: ReactNode): RowItem => [label, value]

export function Rows({ items }: { items: (RowItem | null | false)[] }) {
  return (
    <dl className="rows">
      {items.map(
        (item) =>
          item && (
            <div key={item[0]}>
              <dt>{item[0]}</dt>
              <dd className="num">{item[1]}</dd>
            </div>
          ),
      )}
    </dl>
  )
}

/** 長い文章の項目。空欄の項目は出さない */
export function TextBlocks({ items }: { items: (readonly [string, string])[] }) {
  const filled = items.filter(([, text]) => text !== '')
  if (filled.length === 0) return null
  return (
    <dl>
      {filled.map(([label, text]) => (
        <div className="text-block" key={label}>
          <dt>{label}</dt>
          <dd className="pre-line">{text}</dd>
        </div>
      ))}
    </dl>
  )
}

export function ListLink({ to, onClick, title, detail, side }: { to?: string; onClick?: () => void; title: ReactNode; detail?: ReactNode; side?: ReactNode }) {
  const content = (
    <>
      <div className="list-main">
        <div className="list-title">{title}</div>
        {detail && <div className="caption">{detail}</div>}
      </div>
      {side && <div className="list-side">{side}</div>}
      <ChevronRight size={20} aria-hidden />
    </>
  )
  return to ? (
    <Link className="list-link" to={to}>
      {content}
    </Link>
  ) : (
    <button type="button" className="list-link" onClick={onClick}>
      {content}
    </button>
  )
}

// ---------------------------------------------------------------- 入力部品

interface FieldProps {
  label: string
  required?: boolean
  hint?: ReactNode
  error?: string
  action?: ReactNode
}

interface FieldShellProps extends FieldProps {
  id: string
  children: ReactNode
}

function FieldShell({ id, label, required, hint, error, action, children }: FieldShellProps) {
  return (
    <div className="field">
      <div className="field-head">
        <label className="field-label" htmlFor={id}>
          {label}
          {required && <span className="required">必須</span>}
        </label>
        {action}
      </div>
      {children}
      {error ? (
        <p className="field-error" id={`${id}-note`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="field-hint" id={`${id}-note`}>
            {hint}
          </p>
        )
      )}
    </div>
  )
}

const noteOf = (id: string, { hint, error }: FieldProps) => ({
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error || hint ? `${id}-note` : undefined,
})

type TextFieldProps = FieldProps &
  Omit<ComponentProps<'input'>, 'onChange' | 'value'> & {
    value: string
    onChange: (value: string) => void
  }

export function TextField({ label, required, hint, error, action, onChange, className, ...input }: TextFieldProps) {
  const id = useId()
  return (
    <FieldShell id={id} {...{ label, required, hint, error, action }}>
      <input
        id={id}
        className={classes('input', className)}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        {...noteOf(id, { label, hint, error })}
        {...input}
        onChange={(event) => onChange(event.target.value)}
      />
    </FieldShell>
  )
}

type NumberFieldProps = TextFieldProps & {
  unit?: string
  /** 小数を使わない項目は、小数点の無い数字キーボードにする */
  integer?: boolean
  /** ＋−ボタンで増減する幅。指定すると入力欄の両側にボタンを付ける */
  step?: number
}

/** iPhoneで数字キーボードを開く入力欄 */
export function NumberField({ label, required, hint, error, action, onChange, unit, integer, step, value, ...input }: NumberFieldProps) {
  const id = useId()
  const add = (direction: 1 | -1) => {
    const parsed = parseNumberText(value)
    const current = parsed.kind === 'ok' ? parsed.value : 0
    onChange(D(Math.max(step!, current + direction * step!)).toFixed())
  }
  const field = (
    <div className="input-unit">
      <input
        id={id}
        className="input input-number"
        inputMode={integer ? 'numeric' : 'decimal'}
        pattern={integer ? '[0-9]*' : undefined}
        autoComplete="off"
        value={value}
        {...noteOf(id, { label, hint, error })}
        {...input}
        onChange={(event) => onChange(event.target.value)}
      />
      {unit && <span aria-hidden>{unit}</span>}
    </div>
  )
  return (
    <FieldShell id={id} {...{ label, required, hint, error, action }}>
      {step === undefined ? (
        field
      ) : (
        <div className="stepper">
          <button type="button" className="stepper-button" aria-label={`${label}を${step}減らす`} onClick={() => add(-1)}>
            <Minus size={22} />
          </button>
          {field}
          <button type="button" className="stepper-button" aria-label={`${label}を${step}増やす`} onClick={() => add(1)}>
            <Plus size={22} />
          </button>
        </div>
      )}
    </FieldShell>
  )
}

export function TextArea({ label, value, onChange, hint, error, ...area }: FieldProps & Omit<ComponentProps<'textarea'>, 'onChange'> & { value: string; onChange: (value: string) => void }) {
  const id = useId()
  return (
    <FieldShell id={id} {...{ label, hint, error }}>
      <textarea id={id} className="input" value={value} {...noteOf(id, { label, hint, error })} {...area} onChange={(event) => onChange(event.target.value)} />
    </FieldShell>
  )
}

/** 折りたためる長文入力。閉じていても、入力済みかどうかが分かるよう冒頭を表示する */
export function FoldedTextArea({ label, value, onChange, error, ...area }: { label: string; error?: string; value: string; onChange: (value: string) => void } & Omit<ComponentProps<'textarea'>, 'onChange' | 'value'>) {
  const [open, setOpen] = useState(false)
  return (
    <details className="fold" open={open || Boolean(error)} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {label}
        <span className="fold-preview">{value.trim() || '未入力'}</span>
        <ChevronDown size={20} aria-hidden />
      </summary>
      <div className="fold-body">
        <textarea className="input" aria-label={label} aria-invalid={error ? true : undefined} value={value} {...area} onChange={(event) => onChange(event.target.value)} />
        {error && <p className="field-error">{error}</p>}
      </div>
    </details>
  )
}

export function Fold({ title, defaultOpen = false, children }: { title: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <details className="fold" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {title}
        <ChevronDown size={20} aria-hidden />
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  )
}

export interface SegmentOption<Value extends string> {
  value: Value
  label: string
  tone?: string
}

interface SegmentedProps<Value extends string> extends Omit<FieldProps, 'action'> {
  options: SegmentOption<Value>[]
  value: Value | ''
  onChange: (value: Value | '') => void
  columns?: number
  compact?: boolean
  hideLabel?: boolean
  /** もう一度押すと未選択に戻せる */
  clearable?: boolean
}

export function Segmented<Value extends string>({ label, required, hint, error, options, value, onChange, columns, compact, hideLabel, clearable }: SegmentedProps<Value>) {
  const id = useId()
  return (
    <fieldset className="field" aria-describedby={error || hint ? `${id}-note` : undefined}>
      <legend className={hideLabel ? 'visually-hidden' : 'field-label'} style={{ marginBottom: hideLabel ? 0 : 6 }}>
        {label}
        {required && <span className="required">必須</span>}
      </legend>
      <div
        className={classes('segmented', compact && 'segmented-compact')}
        data-invalid={error ? '' : undefined}
        style={{ gridTemplateColumns: `repeat(${columns ?? options.length}, minmax(0, 1fr))` }}
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className="segment"
            data-tone={option.tone}
            aria-pressed={option.value === value}
            onClick={() => onChange(clearable && option.value === value ? '' : option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {(error || hint) && (
        <p className={error ? 'field-error' : 'field-hint'} id={`${id}-note`}>
          {error || hint}
        </p>
      )}
    </fieldset>
  )
}

export function SelectField({ label, value, onChange, children, hint, error }: FieldProps & { value: string; onChange: (value: string) => void; children: ReactNode }) {
  const id = useId()
  return (
    <FieldShell id={id} {...{ label, hint, error }}>
      <select id={id} className="input" value={value} {...noteOf(id, { label, hint, error })} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
    </FieldShell>
  )
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return (
    <label className="switch-row">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  )
}
