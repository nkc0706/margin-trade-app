import { useCallback, useEffect, useRef, useState } from 'react'
import type { Draft, StoredDraft } from '../data/drafts.ts'
import { clearMirror, loadDraft, mirrorDraft, removeStoredDraft, saveDraft } from '../data/drafts.ts'
import { describeError } from '../data/errors.ts'
import { newId } from '../data/repository.ts'
import { registerFlush } from '../pwa/lifecycle.ts'
import { db } from './AppData.tsx'

const SAVE_DELAY_MS = 250

export interface DraftForm<Form> {
  form: Form
  /** 登録時に使うID。同じ入力から2件登録されないよう、登録が済むまで変わらない */
  recordId: string
  /** 前回の入力途中の内容を復元したか */
  restored: boolean
  /** 最初の状態から何か変更されているか */
  touched: boolean
  savedAt: string | null
  saveError: string | null
  update: (patch: Partial<Form>) => void
  /** 登録直前に呼び、遅れて書き込まれる下書きを止める */
  suspend: () => void
  /** 登録に失敗したときに呼び、今の内容をもう一度下書きとして保存する */
  resume: () => void
  /** 登録後・破棄時に、新しいIDの初期状態のフォームへ戻す */
  reset: () => void
}

interface State<Form> {
  recordId: string
  form: Form
  /** 初期状態。これと同じ内容なら下書きは残さない */
  initial: Form
  restored: boolean
}

const isSame = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b)

const toDraft = <Form,>({ recordId, form, initial }: State<Form>, edits: boolean): Draft<Form> =>
  edits ? { recordId, form, base: initial } : { recordId, form }

/** 古い版の下書きに無い項目は初期値で補い、形の違う値は捨てる */
function completeForm<Form extends object>(stored: unknown, initial: Form): Form | null {
  if (typeof stored !== 'object' || stored === null) return null
  const entries = Object.entries(initial).map(([key, value]) => {
    const saved = (stored as Record<string, unknown>)[key]
    return [key, typeof saved === typeof value ? saved : value]
  })
  return Object.fromEntries(entries) as Form
}

/**
 * 入力途中の内容を自動保存・復元するフォーム。読み込みが終わるまでは null。
 * draftKey は対象ごとに変え、createForm は初期状態（修正画面では登録済みの内容）を返す。
 *
 * edits は登録済みの内容を修正する画面で指定する。下書きの作成後に登録内容が別の操作で変わっていたら、
 * 古い内容で上書きしてしまわないよう、その下書きは使わない。
 */
export function useDraftForm<Form extends object>(
  draftKey: string,
  createForm: () => Form,
  { edits = false }: { edits?: boolean } = {},
): DraftForm<Form> | null {
  const [state, setState] = useState<State<Form> | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  const createRef = useRef(createForm)
  useEffect(() => {
    createRef.current = createForm
  })
  /** 描画を待たずに最新の内容を保存できるよう、state と同じものを持つ */
  const latest = useRef<State<Form> | null>(null)
  const dirty = useRef(false)
  /** 最新の内容が localStorage の控えに残っているか */
  const mirrored = useRef(true)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** 書き込みは1つずつ順番に行い、古い内容が後から届いて新しい内容を上書きすることを防ぐ */
  const queue = useRef<Promise<boolean>>(Promise.resolve(true))

  const show = useCallback((next: State<Form>) => {
    latest.current = next
    setState(next)
  }, [])

  const startFresh = useCallback(
    (recordId = newId()) => {
      const initial = createRef.current()
      show({ recordId, form: initial, initial, restored: false })
    },
    [show],
  )

  const write = useCallback(async (): Promise<boolean> => {
    const current = latest.current
    if (!dirty.current || !current) return true
    dirty.current = false
    try {
      if (isSame(current.form, current.initial)) {
        clearMirror(db, draftKey)
        await removeStoredDraft(db, draftKey)
        setSavedAt(null)
      } else {
        const at = new Date().toISOString()
        await saveDraft(db, draftKey, toDraft(current, edits), at)
        setSavedAt(at)
      }
      setSaveError(null)
      return true
    } catch (error) {
      dirty.current = true
      setSaveError(describeError(error))
      // 控えに残っていれば、アプリを開き直しても復元できる
      return mirrored.current
    }
  }, [draftKey, edits])

  /** 書き込みがすべて終わるまで待つ。入力内容が端末に残っていれば true */
  const persist = useCallback(() => {
    clearTimeout(timer.current)
    queue.current = queue.current.then(write)
    return queue.current
  }, [write])

  useEffect(() => {
    let active = true
    const start = (stored: StoredDraft<Form> | null) => {
      if (!active) return
      const initial = createRef.current()
      if (!stored || (edits && (!stored.base || !isSame(stored.base, initial)))) return startFresh()
      show({ recordId: stored.recordId, form: stored.form, initial, restored: true })
      setSavedAt(stored.savedAt)
    }
    loadDraft(db, draftKey, (form) => completeForm(form, createRef.current())).then(start, (error: unknown) => {
      start(null)
      if (active) setSaveError(describeError(error))
    })
    const unregister = registerFlush(persist)
    return () => {
      active = false
      unregister()
      void persist()
    }
  }, [draftKey, edits, persist, show, startFresh])

  // 何も入力しないまま時間がたったフォームは、使い始めるときに日時を現在へ合わせ直す
  useEffect(() => {
    const refresh = () => {
      const current = latest.current
      if (document.visibilityState === 'visible' && current && isSame(current.form, current.initial)) startFresh(current.recordId)
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [startFresh])

  const markDirty = useCallback(
    (current: State<Form>) => {
      dirty.current = true
      mirrored.current = mirrorDraft(db, draftKey, toDraft(current, edits), new Date().toISOString())
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void persist(), SAVE_DELAY_MS)
    },
    [draftKey, edits, persist],
  )

  const update = useCallback(
    (patch: Partial<Form>) => {
      const current = latest.current
      if (!current) return
      const next = { ...current, form: { ...current.form, ...patch } }
      show(next)
      markDirty(next)
    },
    [markDirty, show],
  )

  const suspend = useCallback(() => {
    clearTimeout(timer.current)
    dirty.current = false
  }, [])

  const resume = useCallback(() => {
    if (latest.current) markDirty(latest.current)
  }, [markDirty])

  const reset = useCallback(() => {
    suspend()
    clearMirror(db, draftKey)
    startFresh()
    setSavedAt(null)
    setSaveError(null)
    queue.current = queue.current.then(async () => {
      try {
        await removeStoredDraft(db, draftKey)
      } catch (error) {
        setSaveError(describeError(error))
      }
      return true
    })
  }, [draftKey, startFresh, suspend])

  if (!state) return null
  const { form, recordId, restored, initial } = state
  return { form, recordId, restored, touched: !isSame(form, initial), savedAt, saveError, update, suspend, resume, reset }
}
