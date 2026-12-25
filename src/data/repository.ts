import { formatCount } from '../domain/numbers.ts'
import { assertConsistent, parseExitInput, parseTradeInput } from '../domain/records.ts'
import type { Exit, ExitInput, Timestamp, Trade, TradeBundle, TradeInput } from '../domain/types.ts'
import type { AppDatabase, RevisionAction, RevisionRecord } from './database.ts'
import { AppError, withReconnect } from './errors.ts'

/*
 * 取引データの読み書き。すべての書き込みは1つのトランザクションで行い、
 * 途中で失敗した場合は何も変更されない。
 */

export const newId = (): string => crypto.randomUUID()

const now = (): Timestamp => new Date().toISOString()

export const DRAFT_KEY = {
  entry: 'entry',
  exit: (tradeId: string) => `exit:${tradeId}`,
  editTrade: (tradeId: string) => `edit-trade:${tradeId}`,
  editExit: (exitId: string) => `edit-exit:${exitId}`,
} as const

export interface Portfolio {
  trades: Trade[]
  exits: Exit[]
}

export const loadPortfolio = (db: AppDatabase): Promise<Portfolio> =>
  withReconnect(db, () =>
    db.transaction('r', db.trades, db.exits, async () => ({
      trades: await db.trades.toArray(),
      exits: await db.exits.toArray(),
    })),
  )

/** トランザクション内で使う。存在しなければ null */
export async function findBundle(db: AppDatabase, tradeId: string): Promise<TradeBundle | null> {
  const trade = await db.trades.get(tradeId)
  if (!trade) return null
  return { trade, exits: await db.exits.where('tradeId').equals(tradeId).toArray() }
}

async function requireBundle(db: AppDatabase, tradeId: string): Promise<TradeBundle> {
  const bundle = await findBundle(db, tradeId)
  if (!bundle) throw new AppError('対象の取引が見つかりません。すでに削除された可能性があります。')
  return bundle
}

const addRevision = (db: AppDatabase, action: RevisionAction, before: TradeBundle, at: Timestamp) =>
  db.revisions.add({ tradeId: before.trade.id, at, action, before })

const deleteDraftsOf = (db: AppDatabase, { trade, exits }: TradeBundle) =>
  db.drafts.bulkDelete([
    DRAFT_KEY.exit(trade.id),
    DRAFT_KEY.editTrade(trade.id),
    ...exits.map((e) => DRAFT_KEY.editExit(e.id)),
  ])

/**
 * 新規取引を登録する。下書きの削除も同じトランザクションで行うため、
 * 「登録できたのに下書きが残る」「下書きが消えたのに登録されていない」は起こらない。
 * id は入力開始時に決めておき、二重タップや再試行でも同じ取引が2件できないようにする。
 */
export async function registerTrade(db: AppDatabase, id: string, value: TradeInput): Promise<Trade> {
  const at = now()
  const trade: Trade = { ...parseTradeInput(value), id, createdAt: at, updatedAt: at, editedAt: null, importedFrom: null }
  await withReconnect(db, () =>
    db.transaction('rw', db.trades, db.drafts, async () => {
      const existing = await db.trades.get(id)
      if (existing && existing.createdAt !== at) throw new AppError('この取引はすでに登録されています。')
      if (!existing) await db.trades.add(trade)
      await db.drafts.delete(DRAFT_KEY.entry)
    }),
  )
  return trade
}

export async function updateTrade(db: AppDatabase, id: string, value: TradeInput): Promise<void> {
  const input = parseTradeInput(value)
  const at = now()
  await withReconnect(db, () =>
    db.transaction('rw', db.trades, db.exits, db.revisions, db.drafts, async () => {
      const before = await requireBundle(db, id)
      const trade: Trade = { ...before.trade, ...input, updatedAt: at, editedAt: at }
      assertConsistent({ trade, exits: before.exits })
      await addRevision(db, 'edit-trade', before, at)
      await db.trades.put(trade)
      await db.drafts.delete(DRAFT_KEY.editTrade(id))
    }),
  )
}

/** 取引を削除する。内容は修正履歴に残るため、設定の「ゴミ箱」から元に戻せる */
export async function deleteTrade(db: AppDatabase, id: string): Promise<void> {
  const at = now()
  await withReconnect(db, () =>
    db.transaction('rw', db.trades, db.exits, db.revisions, db.drafts, async () => {
      const before = await requireBundle(db, id)
      await addRevision(db, 'delete-trade', before, at)
      await db.exits.where('tradeId').equals(id).delete()
      await db.trades.delete(id)
      await deleteDraftsOf(db, before)
    }),
  )
}

export async function registerExit(db: AppDatabase, id: string, tradeId: string, value: ExitInput): Promise<Exit> {
  const at = now()
  const exit: Exit = { ...parseExitInput(value), id, tradeId, createdAt: at, updatedAt: at, editedAt: null }
  await withReconnect(db, () =>
    db.transaction('rw', db.trades, db.exits, db.drafts, async () => {
      const { trade, exits } = await requireBundle(db, tradeId)
      const existing = exits.find((e) => e.id === id)
      if (existing && existing.createdAt !== at) throw new AppError('この決済はすでに登録されています。')
      if (!existing) {
        const remaining = trade.qty - exits.reduce((total, e) => total + e.qty, 0)
        if (exit.qty > remaining) throw new AppError(`決済株数が未決済の${formatCount(remaining)}株を超えています。`)
        assertConsistent({ trade, exits: [...exits, exit] })
        await db.exits.add(exit)
        await db.trades.update(tradeId, { updatedAt: at })
      }
      await db.drafts.delete(DRAFT_KEY.exit(tradeId))
    }),
  )
  return exit
}

export async function updateExit(db: AppDatabase, id: string, value: ExitInput): Promise<void> {
  const input = parseExitInput(value)
  const at = now()
  await withReconnect(db, () =>
    db.transaction('rw', db.trades, db.exits, db.revisions, db.drafts, async () => {
      const current = await db.exits.get(id)
      if (!current) throw new AppError('対象の決済が見つかりません。すでに削除された可能性があります。')
      const before = await requireBundle(db, current.tradeId)
      const exit: Exit = { ...current, ...input, updatedAt: at, editedAt: at }
      assertConsistent({ trade: before.trade, exits: before.exits.map((e) => (e.id === id ? exit : e)) })
      await addRevision(db, 'edit-exit', before, at)
      await db.exits.put(exit)
      await db.trades.update(current.tradeId, { updatedAt: at, editedAt: at })
      await db.drafts.delete(DRAFT_KEY.editExit(id))
    }),
  )
}

export async function deleteExit(db: AppDatabase, id: string): Promise<void> {
  const at = now()
  await withReconnect(db, () =>
    db.transaction('rw', db.trades, db.exits, db.revisions, db.drafts, async () => {
      const current = await db.exits.get(id)
      if (!current) throw new AppError('対象の決済が見つかりません。すでに削除された可能性があります。')
      const before = await requireBundle(db, current.tradeId)
      await addRevision(db, 'delete-exit', before, at)
      await db.exits.delete(id)
      await db.trades.update(current.tradeId, { updatedAt: at, editedAt: at })
      await db.drafts.delete(DRAFT_KEY.editExit(id))
    }),
  )
}

/** 新しい順 */
export async function listRevisions(db: AppDatabase, tradeId: string): Promise<RevisionRecord[]> {
  const revisions = await db.revisions.where('tradeId').equals(tradeId).sortBy('seq')
  return revisions.reverse()
}

/** 削除された取引（取引ごとに最後の1件、新しい順） */
export async function listTrash(db: AppDatabase): Promise<RevisionRecord[]> {
  return db.transaction('r', db.trades, db.revisions, async () => {
    const alive = new Set(await db.trades.toCollection().primaryKeys())
    const latest = new Map<string, RevisionRecord>()
    await db.revisions.each((r) => {
      if (r.action === 'delete-trade' && !alive.has(r.tradeId)) latest.set(r.tradeId, r)
    })
    return [...latest.values()].sort((a, b) => b.seq - a.seq)
  })
}

/** 修正・削除の直前の内容へ戻す。戻す前の内容も履歴に残るので、やり直しもできる */
export async function revertTo(db: AppDatabase, seq: number): Promise<void> {
  const at = now()
  await withReconnect(db, () =>
    db.transaction('rw', db.trades, db.exits, db.revisions, db.drafts, async () => {
      const revision = await db.revisions.get(seq)
      if (!revision) throw new AppError('元に戻すための履歴が見つかりません。')
      const { trade, exits } = revision.before
      const current = await findBundle(db, trade.id)
      if (current) {
        await addRevision(db, 'revert', current, at)
        await db.exits.where('tradeId').equals(trade.id).delete()
        await deleteDraftsOf(db, current)
      }
      await db.trades.put({ ...trade, updatedAt: at, editedAt: current ? at : trade.editedAt })
      await db.exits.bulkPut(exits)
    }),
  )
}

/** 削除済みの取引の控えを完全に消す */
export async function emptyTrash(db: AppDatabase): Promise<void> {
  await withReconnect(db, () =>
    db.transaction('rw', db.trades, db.revisions, async () => {
      const alive = new Set(await db.trades.toCollection().primaryKeys())
      await db.revisions.filter((r) => !alive.has(r.tradeId)).delete()
    }),
  )
}
