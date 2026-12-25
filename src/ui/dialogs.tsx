import { CircleCheck } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { Button, Link, Notice } from './components.tsx'

/** 画面下から出るダイアログ。表示されている間だけ描画する */
export function Sheet({ title, onClose, actions, children }: { title: string; onClose: () => void; actions?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  const closeOnBackdrop = (event: MouseEvent) => {
    if (event.target === ref.current) onClose()
  }
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      onClick={closeOnBackdrop}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <h2 className="sheet-title" id={titleId}>
        {title}
      </h2>
      <div className="sheet-body">{children}</div>
      {actions && <div className="sheet-actions">{actions}</div>}
    </dialog>
  )
}

interface ConfirmProps {
  title: string
  confirmLabel: string
  danger?: boolean
  /** 実行中。ボタンを止めて二重に押されるのを防ぐ */
  busy?: boolean
  /** 実行に失敗したときの説明 */
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
  children: ReactNode
}

export function ConfirmSheet({ title, confirmLabel, danger, busy, error, onConfirm, onCancel, children }: ConfirmProps) {
  return (
    <Sheet
      title={title}
      onClose={() => {
        if (!busy) onCancel()
      }}
      actions={
        <>
          {error && (
            <Notice tone="danger" title="保存できませんでした" live>
              {error}
            </Notice>
          )}
          <Button variant={danger ? 'danger' : 'primary'} block large disabled={busy} onClick={onConfirm}>
            {busy ? '保存しています…' : confirmLabel}
          </Button>
          <Button block disabled={busy} onClick={onCancel}>
            戻る
          </Button>
        </>
      }
    >
      {children}
    </Sheet>
  )
}

// ---------------------------------------------------------------- 完了通知

interface ToastMessage {
  id: number
  text: string
  link?: { to: string; label: string }
}

const TOAST_MS = 5000
let toasts: ToastMessage[] = []
let nextId = 1
const listeners = new Set<() => void>()

function setToasts(next: ToastMessage[]) {
  toasts = next
  for (const listener of listeners) listener()
}

export function showToast(text: string, link?: ToastMessage['link']): void {
  const id = nextId++
  setToasts([{ id, text, link }])
  setTimeout(() => setToasts(toasts.filter((t) => t.id !== id)), TOAST_MS)
}

export function Toasts() {
  const items = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => toasts,
  )
  return (
    <div className="toasts" role="status">
      {items.map((toast) => (
        <div className="toast" key={toast.id}>
          <CircleCheck size={22} aria-hidden />
          <span>{toast.text}</span>
          {toast.link && (
            <Link to={toast.link.to} onClick={() => setToasts([])}>
              {toast.link.label}
            </Link>
          )}
        </div>
      ))}
    </div>
  )
}
