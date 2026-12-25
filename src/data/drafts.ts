import { isTimestamp } from '../domain/dates.ts'
import type { Timestamp } from '../domain/types.ts'
import type { AppDatabase } from './database.ts'
import { withReconnect } from './errors.ts'

/*
 * 入力途中の内容（下書き）の保存。
 *
 * 保存先は IndexedDB。ただし書き込みは非同期なので、アプリを強制終了した瞬間の
 * 最後の入力が間に合わないことがある。それを補うため同期的に書ける localStorage にも
 * 控えを置き、読み込み時に新しい方を採用する。
 */

export interface Draft<Form> {
  /** 登録時に使うID。下書きと一緒に保持することで、復元後に登録しても重複しない */
  recordId: string
  form: Form
  /** 修正画面だけが持つ、修正を始めたときの登録内容 */
  base?: Form
}

export interface StoredDraft<Form> extends Draft<Form> {
  savedAt: Timestamp
}

const MIRROR_PREFIX = 'mtm:draft:'

const mirrorKey = (db: AppDatabase, key: string) => `${MIRROR_PREFIX}${db.name}:${key}`

function readMirror(db: AppDatabase, key: string): { data: unknown; savedAt: Timestamp } | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(mirrorKey(db, key)) ?? 'null')
    const { data, savedAt } = (parsed ?? {}) as { data?: unknown; savedAt?: unknown }
    return isTimestamp(savedAt) ? { data, savedAt } : null
  } catch {
    return null
  }
}

export function clearMirror(db: AppDatabase, key: string): void {
  try {
    localStorage.removeItem(mirrorKey(db, key))
  } catch {
    /* 控えが消せなくても、登録済みIDの確認で復元されない */
  }
}

/** 入力のたびに同期で呼ぶ控えの保存。保存できたら true */
export function mirrorDraft<Form>(db: AppDatabase, key: string, draft: Draft<Form>, savedAt: Timestamp): boolean {
  try {
    localStorage.setItem(mirrorKey(db, key), JSON.stringify({ data: draft, savedAt }))
    return true
  } catch {
    return false
  }
}

const isRegistered = async (db: AppDatabase, recordId: string) =>
  (await db.trades.get(recordId)) !== undefined || (await db.exits.get(recordId)) !== undefined

/** 登録済みの内容が遅れて下書きとして書き戻されることを防ぐため、同じトランザクションで確認する */
export const saveDraft = <Form>(db: AppDatabase, key: string, draft: Draft<Form>, savedAt: Timestamp): Promise<void> =>
  withReconnect(db, () =>
    db.transaction('rw', db.drafts, db.trades, db.exits, async () => {
      if (await isRegistered(db, draft.recordId)) return
      await db.drafts.put({ key, data: draft, savedAt })
    }),
  )

/** IndexedDB の下書きだけを消す。控えはその場で clearMirror を呼んで消すこと（後から入力された控えを巻き込まないため） */
export const removeStoredDraft = (db: AppDatabase, key: string): Promise<void> => withReconnect(db, () => db.drafts.delete(key))

/**
 * 強制終了で IndexedDB への書き込みが間に合わなかった下書きを、控えから書き戻す。起動時に一度だけ呼ぶ。
 * 書き戻している間にも入力は進むため、IndexedDB の新しい下書きを上書きせず、控えも読んだ時点のものだけを消す。
 */
export async function recoverMirroredDrafts(db: AppDatabase): Promise<void> {
  const prefix = mirrorKey(db, '')
  let keys: string[]
  try {
    keys = Object.keys(localStorage).flatMap((name) => (name.startsWith(prefix) ? [name.slice(prefix.length)] : []))
  } catch {
    return
  }
  for (const key of keys) {
    const mirror = readMirror(db, key)
    const draft = mirror?.data as Draft<unknown> | undefined
    if (!mirror || typeof draft?.recordId !== 'string') {
      clearMirror(db, key)
      continue
    }
    await withReconnect(db, () =>
      db.transaction('rw', db.drafts, db.trades, db.exits, async () => {
        const stored = await db.drafts.get(key)
        if (stored && stored.savedAt >= mirror.savedAt) return
        if (await isRegistered(db, draft.recordId)) return
        await db.drafts.put({ key, data: draft, savedAt: mirror.savedAt })
      }),
    )
    if (readMirror(db, key)?.savedAt === mirror.savedAt) clearMirror(db, key)
  }
}

/** 保存済みの下書きを読み込む。parse は古い版の下書きに項目が足りない場合などを補う */
export async function loadDraft<Form>(
  db: AppDatabase,
  key: string,
  parse: (form: unknown) => Form | null,
): Promise<StoredDraft<Form> | null> {
  // 起動時の書き戻しと同時に走っても取りこぼさないよう、控えを先に読む
  const mirror = readMirror(db, key)
  const stored = await withReconnect(db, () => db.drafts.get(key))
  const newest = mirror && (!stored || mirror.savedAt > stored.savedAt) ? mirror : stored
  if (!newest) return null

  const { recordId, form, base } = (newest.data ?? {}) as Partial<Draft<unknown>>
  const parsed = parse(form)
  if (typeof recordId !== 'string' || parsed === null || (await isRegistered(db, recordId))) {
    clearMirror(db, key)
    await removeStoredDraft(db, key)
    return null
  }
  const parsedBase = base === undefined ? undefined : (parse(base) ?? undefined)
  return { recordId, form: parsed, ...(parsedBase && { base: parsedBase }), savedAt: newest.savedAt }
}
