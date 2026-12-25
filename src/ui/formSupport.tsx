import { useCallback, useRef, useState } from 'react'
import type { FieldErrors, Warning } from '../domain/validation.ts'
import { formatTimestamp } from '../domain/dates.ts'
import { Button, Notice } from './components.tsx'
import type { DraftForm } from './useDraftForm.ts'

/**
 * 入力欄のエラーをいつ見せるかを管理する。
 * 入力の途中で赤くならないよう、欄を離れたとき、または登録を押したときに表示する。
 */
export function useVisibleErrors<Form extends object>(form: Form, errors: FieldErrors<Form>) {
  const [attempted, setAttempted] = useState(false)
  const [left, setLeft] = useState<ReadonlySet<keyof Form>>(new Set())
  const container = useRef<HTMLDivElement>(null)

  const errorOf = (key: keyof Form): string | undefined =>
    attempted || (left.has(key) && form[key] !== '') ? errors[key] : undefined

  const leave = (key: keyof Form) => () => setLeft((current) => (current.has(key) ? current : new Set(current).add(key)))

  /** すべてのエラーを表示し、最初の欄へ移動する */
  const revealAll = useCallback(() => {
    setAttempted(true)
    requestAnimationFrame(() => {
      const first = container.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid] button')
      first?.scrollIntoView({ block: 'center' })
      first?.focus({ preventScroll: true })
    })
  }, [])

  const hideAll = useCallback(() => {
    setAttempted(false)
    setLeft(new Set())
  }, [])

  return { container, errorOf, leave, revealAll, hideAll, attempted }
}

export function Warnings({ warnings }: { warnings: Warning[] }) {
  if (warnings.length === 0) return null
  return (
    <div className="stack-tight">
      {warnings.map(({ tone, text }) => (
        <Notice key={text} tone={tone === 'danger' ? 'danger' : 'warn'}>
          {text}
        </Notice>
      ))}
    </div>
  )
}

/** 復元したことを知らせ、不要なら初期状態へ戻せるようにする */
export function RestoredNotice<Form>({ draft, label, onDiscard }: { draft: DraftForm<Form>; label: string; onDiscard: () => void }) {
  if (!draft.restored) return null
  return (
    <Notice title={`${label}の途中だった内容を復元しました`}>
      <Button variant="secondary" onClick={onDiscard}>
        破棄してやり直す
      </Button>
    </Notice>
  )
}

export function DraftStatus<Form>({ draft }: { draft: DraftForm<Form> }) {
  if (draft.saveError) {
    return (
      <Notice tone="danger" title="下書きを保存できていません" live>
        {draft.saveError}
      </Notice>
    )
  }
  return (
    <p className="caption" style={{ textAlign: 'center' }}>
      {draft.savedAt ? `下書きを自動保存しました（${formatTimestamp(draft.savedAt).slice(-5)}）` : '入力した内容は下書きとして自動保存されます'}
    </p>
  )
}

/** 任意項目の書き忘れを、登録前に一度だけ知らせる */
export function MissingItems({ missing }: { missing: string[] }) {
  if (missing.length === 0) return null
  return <Notice title="未入力の項目があります">{missing.join('・')}</Notice>
}
