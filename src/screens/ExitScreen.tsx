import { useState } from 'react'
import { DRAFT_KEY, registerExit, updateExit } from '../data/repository.ts'
import { updateSettings } from '../data/settings.ts'
import type { ExitView, TradeView } from '../domain/calc.ts'
import { formatDateTime } from '../domain/dates.ts'
import { formatCount, formatPrice, formatYen } from '../domain/numbers.ts'
import type { ExitInput } from '../domain/types.ts'
import type { ExitCheck, ExitForm } from '../domain/validation.ts'
import { checkExit, emptyExitForm, exitFormOf } from '../domain/validation.ts'
import { db, useAppData } from '../ui/AppData.tsx'
import { Button, Card, Link, Pnl, row, Rows, RValue, SideBadge } from '../ui/components.tsx'
import { ConfirmSheet, showToast } from '../ui/dialogs.tsx'
import { ExitFields, remainingAfter } from '../ui/ExitFields.tsx'
import { DraftStatus, MissingItems, RestoredNotice, useVisibleErrors, Warnings } from '../ui/formSupport.tsx'
import { goBack } from '../ui/router.ts'
import type { DraftForm } from '../ui/useDraftForm.ts'
import { useDraftForm } from '../ui/useDraftForm.ts'
import { useSubmit } from '../ui/useSubmit.ts'

function PositionHeading({ view }: { view: TradeView }) {
  const { trade } = view
  return (
    <Card>
      <div className="position-top">
        <h2 className="position-name">
          {trade.code} {trade.name}
        </h2>
        <SideBadge side={trade.side} />
      </div>
      <dl className="position-grid">
        <div>
          <dt>エントリー</dt>
          <dd>{formatPrice(trade.entryPrice)}円</dd>
        </div>
        <div>
          <dt>損切り</dt>
          <dd>{formatPrice(trade.stopPrice)}円</dd>
        </div>
        <div>
          <dt>未決済</dt>
          <dd>
            {formatCount(view.remainingQty)}
            {view.isPartiallyClosed && <span className="caption"> / {formatCount(trade.qty)}</span>}株
          </dd>
        </div>
      </dl>
      <div className="position-foot">
        <span className="muted">{formatDateTime(trade.entryAt)}</span>
        <Link className="field-action" to={`/history/${trade.id}`}>
          取引の詳細
        </Link>
      </div>
    </Card>
  )
}

function ExitSummary({ input, check, remaining }: { input: ExitInput; check: ExitCheck; remaining: number }) {
  return (
    <div className="stack">
      <Warnings warnings={check.warnings} />
      <Rows
        items={[
          ['決済日時', formatDateTime(input.exitAt)],
          ['決済価格', `${formatPrice(input.price)}円`],
          ['決済株数', `${formatCount(input.qty)}株`],
          ['コスト', formatYen(input.cost)],
          row('実現損益', <Pnl value={check.preview?.pnl ?? null} />),
          row('実現R', <RValue value={check.preview?.r ?? null} />),
          ['決済後の残り', remaining === 0 ? 'なし（決済済みになります）' : `${formatCount(remaining)}株`],
        ]}
      />
      <MissingItems missing={check.missing} />
    </div>
  )
}

interface ExitEditorProps {
  view: TradeView
  draft: DraftForm<ExitForm>
  availableQty: number
  /** 修正する決済。新しい決済なら省略 */
  target?: ExitView
}

function ExitEditor({ view, draft, availableQty, target }: ExitEditorProps) {
  const { settings } = useAppData()
  const { form, update } = draft
  const check = checkExit(form, { trade: view.trade, availableQty, choices: settings.choices, existing: target?.exit })
  const { container, errorOf, leave, revealAll, hideAll, attempted } = useVisibleErrors(form, check.errors)
  const [confirming, setConfirming] = useState(false)
  const submission = useSubmit()
  const errorCount = Object.keys(check.errors).length
  const remaining = remainingAfter(availableQty, check)

  const save = async () => {
    const { input } = check
    if (!input) return
    draft.suspend()
    const saved = await submission.run(async () => {
      if (target) await updateExit(db, target.exit.id, input)
      else await registerExit(db, draft.recordId, view.trade.id, input)
    })
    if (!saved) {
      draft.resume()
      return
    }
    setConfirming(false)
    draft.reset()
    if (input.excursionMode !== settings.excursionMode) {
      updateSettings(db, { excursionMode: input.excursionMode }).catch(() => undefined)
    }
    if (target) {
      showToast('決済を修正しました')
      goBack(`/history/${view.trade.id}`)
      return
    }
    const link = { to: `/history/${view.trade.id}`, label: '詳細を見る' }
    showToast(remaining === 0 ? `${view.trade.code} をすべて決済しました` : `決済を登録しました（残り${formatCount(remaining)}株）`, link)
    goBack('/positions')
  }

  return (
    <div className="stack" ref={container}>
      <PositionHeading view={view} />
      <RestoredNotice
        draft={draft}
        label={target ? '修正' : '決済入力'}
        onDiscard={() => {
          draft.reset()
          hideAll()
        }}
      />
      <ExitFields {...{ form, update, check, availableQty, errorOf, leave }} choices={settings.choices} />
      <Card>
        <div className="stack">
          {attempted && errorCount > 0 && <p className="field-error">入力を直す必要がある項目が{errorCount}件あります</p>}
          <Button
            variant="primary"
            large
            block
            disabled={target && !draft.touched}
            onClick={() => {
              if (!check.input) return revealAll()
              submission.clearError()
              setConfirming(true)
            }}
          >
            {target ? '修正内容を確認' : '決済を登録'}
          </Button>
          <DraftStatus draft={draft} />
        </div>
      </Card>

      {confirming && check.input && (
        <ConfirmSheet
          title={target ? 'この内容に修正しますか？' : 'この内容で決済を登録しますか？'}
          confirmLabel={target ? '修正を保存する' : '決済を登録する'}
          busy={submission.busy}
          error={submission.error}
          onConfirm={() => void save()}
          onCancel={() => setConfirming(false)}
        >
          <ExitSummary input={check.input} check={check} remaining={remaining} />
        </ConfirmSheet>
      )}
    </div>
  )
}

export function ExitScreen({ view }: { view: TradeView }) {
  const { settings } = useAppData()
  const draft = useDraftForm(DRAFT_KEY.exit(view.trade.id), () => emptyExitForm(view.remainingQty, settings.excursionMode))
  if (!draft) return null
  return <ExitEditor view={view} draft={draft} availableQty={view.remainingQty} />
}

export function EditExitScreen({ view, target }: { view: TradeView; target: ExitView }) {
  const draft = useDraftForm(DRAFT_KEY.editExit(target.exit.id), () => exitFormOf(target.exit), { edits: true })
  if (!draft) return null
  return <ExitEditor view={view} draft={draft} availableQty={view.remainingQty + target.exit.qty} target={target} />
}
