import { useMemo, useState } from 'react'
import { DRAFT_KEY, registerTrade, updateTrade } from '../data/repository.ts'
import type { TradeView } from '../domain/calc.ts'
import { formatDateTime } from '../domain/dates.ts'
import { formatCount, formatPrice, formatYen } from '../domain/numbers.ts'
import type { Trade, TradeInput } from '../domain/types.ts'
import type { EntryCheck, EntryForm } from '../domain/validation.ts'
import { checkEntry, emptyEntryForm, entryFormOf } from '../domain/validation.ts'
import { requestPersistence } from '../pwa/device.ts'
import { db, useAppData } from '../ui/AppData.tsx'
import { Button, Card, formatRatio, row, Rows, SideBadge } from '../ui/components.tsx'
import { ConfirmSheet, showToast } from '../ui/dialogs.tsx'
import { EntryFields } from '../ui/EntryFields.tsx'
import { DraftStatus, MissingItems, RestoredNotice, useVisibleErrors, Warnings } from '../ui/formSupport.tsx'
import { InstallGuide } from '../ui/InstallGuide.tsx'
import { goBack } from '../ui/router.ts'
import type { DraftForm } from '../ui/useDraftForm.ts'
import { useDraftForm } from '../ui/useDraftForm.ts'
import { useSubmit } from '../ui/useSubmit.ts'

function EntrySummary({ input, check }: { input: TradeInput; check: EntryCheck }) {
  const { plannedLoss, plannedRR } = check.risk
  return (
    <div className="stack">
      <Warnings warnings={check.warnings} />
      <Rows
        items={[
          ['銘柄', `${input.code} ${input.name}`],
          row('売買区分', <SideBadge side={input.side} />),
          ['エントリー', formatDateTime(input.entryAt)],
          ['エントリー価格', `${formatPrice(input.entryPrice)}円`],
          ['損切り価格', `${formatPrice(input.stopPrice)}円`],
          input.targetPrice !== null && ['想定利確価格', `${formatPrice(input.targetPrice)}円`],
          ['株数', `${formatCount(input.qty)}株`],
          row('予定損失', <span className={check.overLimit ? 'loss' : undefined}>{formatYen(plannedLoss ?? 0)}</span>),
          ['予定RR', formatRatio(plannedRR)],
        ]}
      />
      <MissingItems missing={check.missing} />
    </div>
  )
}

export function EntryScreen() {
  const { views, settings } = useAppData()
  const trades = useMemo(() => views.map((v) => v.trade), [views])
  const draft = useDraftForm(DRAFT_KEY.entry, () => emptyEntryForm())
  if (!draft) return null
  return <EntryEditor draft={draft} trades={trades} riskLimit={settings.riskLimit} />
}

interface EntryEditorProps {
  draft: DraftForm<EntryForm>
  trades: Trade[]
  riskLimit: number
  /** 修正する取引。新規なら省略 */
  target?: TradeView
}

function EntryEditor({ draft, trades, riskLimit, target }: EntryEditorProps) {
  const { settings } = useAppData()
  const { form, update } = draft
  const check = checkEntry(form, {
    riskLimit,
    existing: target && { closedQty: target.closedQty, firstExitAt: target.exits[0]?.exit.exitAt ?? null },
  })
  const { container, errorOf, leave, revealAll, hideAll, attempted } = useVisibleErrors(form, check.errors)
  const [confirming, setConfirming] = useState(false)
  const submission = useSubmit()
  const errorCount = Object.keys(check.errors).length

  const discard = () => {
    draft.reset()
    hideAll()
    window.scrollTo({ top: 0 })
  }

  const submit = () => {
    if (!check.input) return revealAll()
    submission.clearError()
    setConfirming(true)
  }

  const save = async () => {
    const { input } = check
    if (!input) return
    draft.suspend()
    const saved = await submission.run(async () => {
      if (target) await updateTrade(db, target.trade.id, input)
      else await registerTrade(db, draft.recordId, input)
    })
    if (!saved) {
      // 失敗時は入力内容をそのまま残す
      draft.resume()
      return
    }
    setConfirming(false)
    discard()
    if (target) {
      showToast('取引を修正しました')
      goBack(`/history/${target.trade.id}`)
      return
    }
    showToast(`登録しました：${input.code} ${input.name}`, { to: '/positions', label: '建玉を見る' })
    void requestPersistence()
  }

  return (
    <div className="stack" ref={container}>
      <InstallGuide />
      <RestoredNotice draft={draft} label={target ? '修正' : '入力'} onDiscard={discard} />
      <EntryFields {...{ form, update, check, riskLimit, trades, errorOf, leave }} holdingMode={settings.holdingMode} />

      <Card title={target ? '修正内容の保存' : '登録'} step={4}>
        <div className="stack">
          {attempted && errorCount > 0 && <p className="field-error">入力を直す必要がある項目が{errorCount}件あります</p>}
          <Button variant="primary" large block disabled={target && !draft.touched} onClick={submit}>
            {target ? '修正内容を確認' : '取引を登録'}
          </Button>
          <DraftStatus draft={draft} />
          {draft.touched && !target && (
            <Button variant="plain-danger" onClick={discard}>
              入力内容を破棄する
            </Button>
          )}
        </div>
      </Card>

      {confirming && check.input && (
        <ConfirmSheet
          title={target ? 'この内容に修正しますか？' : 'この内容で登録しますか？'}
          confirmLabel={target ? '修正を保存する' : '登録する'}
          busy={submission.busy}
          error={submission.error}
          onConfirm={() => void save()}
          onCancel={() => setConfirming(false)}
        >
          <EntrySummary input={check.input} check={check} />
        </ConfirmSheet>
      )}
    </div>
  )
}

export function EditTradeScreen({ target }: { target: TradeView }) {
  const { views } = useAppData()
  const trades = useMemo(() => views.map((v) => v.trade), [views])
  const draft = useDraftForm(DRAFT_KEY.editTrade(target.trade.id), () => entryFormOf(target.trade), { edits: true })
  if (!draft) return null
  // 上限は登録当時の値で判定し、設定変更で過去の評価が変わらないようにする
  return <EntryEditor draft={draft} trades={trades} riskLimit={target.trade.riskLimit} target={target} />
}
