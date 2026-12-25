// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/data/database.ts'
import { loadDraft, mirrorDraft, recoverMirroredDrafts, saveDraft } from '../src/data/drafts.ts'
import { describeError } from '../src/data/errors.ts'
import {
  deleteExit, deleteTrade, DRAFT_KEY, emptyTrash, listRevisions, listTrash, loadPortfolio, newId, registerExit, registerTrade, revertTo,
  updateExit, updateTrade,
} from '../src/data/repository.ts'
import { exitInput, openTestDatabase, tradeInput } from './helpers.ts'

let db: AppDatabase
beforeEach(() => {
  db = openTestDatabase()
  localStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
})

const asForm = (value: unknown) => value as { code: string }

describe('新規登録', () => {
  it('取引を保存し、同じトランザクションで下書きを消す', async () => {
    const id = newId()
    await saveDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '7203' } }, new Date().toISOString())
    await registerTrade(db, id, tradeInput())
    expect((await loadPortfolio(db)).trades).toMatchObject([{ id, code: '7203', editedAt: null }])
    expect(await db.drafts.count()).toBe(0)
  })

  it('連続登録しても過去の取引は上書きされない', async () => {
    for (const code of ['7203', '6758', '7203']) await registerTrade(db, newId(), tradeInput({ code }))
    const { trades } = await loadPortfolio(db)
    expect(trades).toHaveLength(3)
    expect(new Set(trades.map((t) => t.id)).size).toBe(3)
  })

  it('同時に2回登録しても1件しか保存されない（二重タップ）', async () => {
    const id = newId()
    const results = await Promise.allSettled([registerTrade(db, id, tradeInput()), registerTrade(db, id, tradeInput())])
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1)
    expect(await db.trades.count()).toBe(1)
  })

  it('保存に失敗したら下書きは残り、分かる言葉で理由を示す', async () => {
    const id = newId()
    await saveDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '7203' } }, new Date().toISOString())
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const error = await registerTrade(db, id, tradeInput()).catch((e: unknown) => e)
    expect(describeError(error)).toContain('空き容量が足りない')
    vi.restoreAllMocks()
    expect(await db.trades.count()).toBe(0)
    expect((await loadDraft(db, DRAFT_KEY.entry, asForm))?.form.code).toBe('7203')
  })

  it('不正な値は画面を経由しなくても保存されない', async () => {
    await expect(registerTrade(db, newId(), tradeInput({ entryPrice: Number.NaN }))).rejects.toThrow('エントリー価格')
    await expect(registerTrade(db, newId(), tradeInput({ qty: 0.5 }))).rejects.toThrow('株数')
    expect(await db.trades.count()).toBe(0)
  })
})

describe('決済', () => {
  it('部分決済を重ねて記録し、残りを超える決済は拒否する', async () => {
    const trade = await registerTrade(db, newId(), tradeInput({ qty: 300 }))
    await registerExit(db, newId(), trade.id, exitInput({ qty: 100 }))
    await registerExit(db, newId(), trade.id, exitInput({ qty: 100, price: 2340 }))
    await expect(registerExit(db, newId(), trade.id, exitInput({ qty: 200 }))).rejects.toThrow('未決済の100株を超えています')
    await registerExit(db, newId(), trade.id, exitInput({ qty: 100 }))
    expect((await loadPortfolio(db)).exits.map((e) => e.qty)).toEqual([100, 100, 100])
  })

  it('同時に2回決済しても1件しか保存されない', async () => {
    const trade = await registerTrade(db, newId(), tradeInput({ qty: 300 }))
    const id = newId()
    await Promise.allSettled([registerExit(db, id, trade.id, exitInput({ qty: 100 })), registerExit(db, id, trade.id, exitInput({ qty: 100 }))])
    expect(await db.exits.count()).toBe(1)
  })

  it('決済を修正・削除でき、修正日時が取引に残る', async () => {
    const trade = await registerTrade(db, newId(), tradeInput({ qty: 200 }))
    const exit = await registerExit(db, newId(), trade.id, exitInput({ qty: 100 }))
    await expect(updateExit(db, exit.id, exitInput({ qty: 300 }))).rejects.toThrow('建株数')
    await updateExit(db, exit.id, exitInput({ qty: 200, price: 2350 }))
    expect(await db.exits.get(exit.id)).toMatchObject({ qty: 200, price: 2350, editedAt: expect.any(String) })
    expect((await db.trades.get(trade.id))?.editedAt).not.toBeNull()
    await deleteExit(db, exit.id)
    expect(await db.exits.count()).toBe(0)
  })
})

describe('履歴修正と履歴削除', () => {
  it('修正日時を保存し、修正前の内容へ戻せる', async () => {
    const trade = await registerTrade(db, newId(), tradeInput({ reason: '元の理由' }))
    await updateTrade(db, trade.id, tradeInput({ reason: '書き換え' }))
    const edited = await db.trades.get(trade.id)
    expect(edited).toMatchObject({ reason: '書き換え', createdAt: trade.createdAt })
    expect(edited!.editedAt! >= trade.createdAt).toBe(true)

    const [revision] = await listRevisions(db, trade.id)
    expect(revision).toMatchObject({ action: 'edit-trade', before: { trade: { reason: '元の理由' } } })
    await revertTo(db, revision!.seq)
    expect((await db.trades.get(trade.id))?.reason).toBe('元の理由')
  })

  it('決済済みの株数を下回る修正は拒否し、何も変えない', async () => {
    const trade = await registerTrade(db, newId(), tradeInput({ qty: 300 }))
    await registerExit(db, newId(), trade.id, exitInput({ qty: 200 }))
    await expect(updateTrade(db, trade.id, tradeInput({ qty: 100 }))).rejects.toThrow('建株数')
    expect((await db.trades.get(trade.id))?.qty).toBe(300)
    expect(await db.revisions.count()).toBe(0)
  })

  it('削除すると決済も消えるが、ゴミ箱から決済ごと元に戻せる', async () => {
    const keep = await registerTrade(db, newId(), tradeInput({ code: '6758' }))
    const trade = await registerTrade(db, newId(), tradeInput())
    await registerExit(db, newId(), trade.id, exitInput())
    await deleteTrade(db, trade.id)
    expect((await loadPortfolio(db)).trades.map((t) => t.id)).toEqual([keep.id])
    expect(await db.exits.count()).toBe(0)

    const [trashed] = await listTrash(db)
    expect(trashed?.before.exits).toHaveLength(1)
    await revertTo(db, trashed!.seq)
    expect(await db.trades.count()).toBe(2)
    expect(await db.exits.count()).toBe(1)
    expect(await listTrash(db)).toEqual([])
  })

  it('ゴミ箱を空にしても、残っている取引の修正履歴は消えない', async () => {
    const keep = await registerTrade(db, newId(), tradeInput())
    await updateTrade(db, keep.id, tradeInput({ reason: '修正' }))
    const removed = await registerTrade(db, newId(), tradeInput())
    await deleteTrade(db, removed.id)
    await emptyTrash(db)
    expect(await listTrash(db)).toEqual([])
    expect(await listRevisions(db, keep.id)).toHaveLength(1)
  })
})

describe('下書き', () => {
  const at = (second: number) => new Date(Date.UTC(2026, 11, 25, 0, 0, second)).toISOString()

  it('アプリを開き直しても復元する', async () => {
    const id = newId()
    await saveDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '7203' } }, at(1))
    db.close()
    await db.open()
    expect(await loadDraft(db, DRAFT_KEY.entry, asForm)).toEqual({ recordId: id, form: { code: '7203' }, savedAt: at(1) })
  })

  it('強制終了でIndexedDBに間に合わなかった最後の入力は控えから復元する', async () => {
    const id = newId()
    await saveDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '72' } }, at(1))
    mirrorDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '7203' } }, at(2))
    expect((await loadDraft(db, DRAFT_KEY.entry, asForm))?.form.code).toBe('7203')
  })

  it('起動時に控えを書き戻し、ほかの画面からも下書きがあると分かるようにする', async () => {
    const id = newId()
    mirrorDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '7203' } }, at(2))
    await recoverMirroredDrafts(db)
    expect(await db.drafts.get(DRAFT_KEY.entry)).toMatchObject({ data: { recordId: id, form: { code: '7203' } }, savedAt: at(2) })

    // IndexedDB側の方が新しければ、古い控えで上書きしない
    mirrorDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '古い' } }, at(1))
    await recoverMirroredDrafts(db)
    expect((await loadDraft(db, DRAFT_KEY.entry, asForm))?.form.code).toBe('7203')
  })

  it('書き戻している間に入力された内容を、古い内容で消さない', async () => {
    const id = newId()
    mirrorDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '72' } }, at(1))
    const recovering = recoverMirroredDrafts(db)
    mirrorDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '7203' } }, at(3))
    await recovering
    // IndexedDBへの保存が間に合わないままアプリが終了しても、控えから最新の内容を復元できる
    expect((await loadDraft(db, DRAFT_KEY.entry, asForm))?.form.code).toBe('7203')
  })

  it('登録が済んだ内容は、控えが残っていても下書きとして復活しない', async () => {
    const id = newId()
    mirrorDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '7203' } }, at(1))
    await registerTrade(db, id, tradeInput())
    await saveDraft(db, DRAFT_KEY.entry, { recordId: id, form: { code: '7203' } }, at(2))
    expect(await loadDraft(db, DRAFT_KEY.entry, asForm)).toBeNull()
    expect(await db.drafts.count()).toBe(0)
  })
})
