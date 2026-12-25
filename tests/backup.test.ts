import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/data/database.ts'
import { createDatabase, DATABASE_VERSION } from '../src/data/database.ts'
import { databaseName } from '../src/data/environment.ts'
import { deleteTrade, loadPortfolio, newId, registerExit, registerTrade, updateTrade } from '../src/data/repository.ts'
import { readSettings, updateSettings } from '../src/data/settings.ts'
import { buildBackup, listSnapshots, parseBackup, restoreBackup, restoreSnapshot } from '../src/io/backup.ts'
import { canonicalJson, sha256Hex } from '../src/io/checksum.ts'
import { exitInput, openTestDatabase, tradeInput } from './helpers.ts'

let db: AppDatabase
beforeEach(() => {
  db = openTestDatabase()
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
})

const contents = async (target: AppDatabase) => {
  const { trades, exits } = await loadPortfolio(target)
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
  return { trades: trades.sort(byId), exits: exits.sort(byId) }
}

async function seed(target: AppDatabase) {
  const first = await registerTrade(target, newId(), tradeInput({ qty: 300 }))
  await registerExit(target, newId(), first.id, exitInput({ qty: 100 }))
  await registerExit(target, newId(), first.id, exitInput({ qty: 100, price: 2310.5, cost: 12.5 }))
  const second = await registerTrade(target, newId(), tradeInput({ code: '6758', side: 'short', stopPrice: 2320, targetPrice: 2250 }))
  return { first, second }
}

/** 中身を書き換えたうえで、チェックサムだけは正しく付け直す */
async function forge(
  json: string,
  change: (data: { trades: Record<string, unknown>[]; exits: Record<string, unknown>[] }, backup: Record<string, unknown>) => void,
) {
  const { checksum, ...backup } = JSON.parse(json)
  change(backup.data, backup)
  return JSON.stringify({ ...backup, checksum: { ...checksum, value: await sha256Hex(canonicalJson(backup)) } })
}

describe('バックアップと復元', () => {
  it('全データを書き出し、空の端末へ完全に復元できる', async () => {
    const { first } = await seed(db)
    await updateTrade(db, first.id, tradeInput({ qty: 300, reason: '修正後' }))
    await updateSettings(db, { riskLimit: 5000 })
    const { json } = await buildBackup(db, 'production')

    const other = openTestDatabase()
    await restoreBackup(other, 'production', await parseBackup(json), 'replace')
    expect(await contents(other)).toEqual(await contents(db))
    expect((await readSettings(other)).riskLimit).toBe(5000)
    expect(await other.revisions.count()).toBe(1)
    other.close()
  })

  it.each([
    ['途中で切れたファイル', async (json: string) => json.slice(0, -50), '途中で切れている'],
    ['1文字だけ書き換えたファイル', async (json: string) => json.replace('"entryPrice": 2300', '"entryPrice": 2301'), 'チェックサムが一致しません'],
    ['別アプリのJSON', async () => '{"foo":1}', 'このアプリで作成したバックアップファイルではありません'],
    ['新しい版のバックアップ', async (json: string) => json.replace('"formatVersion": 1', '"formatVersion": 99'), 'アプリを更新'],
    ['株価が文字列の取引', (json: string) => forge(json, (d) => (d.trades[0]!.entryPrice = '2300')), 'エントリー価格'],
    ['取引のない決済', (json: string) => forge(json, (d) => (d.exits[0]!.tradeId = newId())), '対応する取引のない決済'],
    ['建株数を超える決済', (json: string) => forge(json, (d) => (d.exits[0]!.qty = 500)), '建株数'],
    ['IDの重複', (json: string) => forge(json, (d) => d.trades.push(d.trades[0]!)), 'IDが重複'],
    ['データ区分を消したファイル', async (json: string) => json.replace('"environment": "production",', ''), 'チェックサムが一致しません'],
    ['データ区分が不明なファイル', (json: string) => forge(json, (_, b) => delete b.environment), '本番とテストのどちらのデータか分かりません'],
  ])('%s は復元前に拒否する', async (_, damage, message) => {
    await seed(db)
    const { json } = await buildBackup(db, 'production')
    await expect(parseBackup(await damage(json))).rejects.toThrow(message)
  })

  it('統合は取引IDで重複を防ぎ、新しい方の内容を残す', async () => {
    const { first, second } = await seed(db)
    const old = await buildBackup(db, 'production')

    await vi.waitUntil(() => new Date().toISOString() > second.updatedAt)
    await updateTrade(db, first.id, tradeInput({ qty: 300, reason: '端末で後から修正' }))
    await deleteTrade(db, second.id)
    const added = await registerTrade(db, newId(), tradeInput({ code: '9984' }))

    const summary = await restoreBackup(db, 'production', await parseBackup(old.json), 'merge')
    expect(summary).toEqual({ added: 1, updated: 0, unchanged: 1, total: 3 })
    expect((await db.trades.get(first.id))?.reason).toBe('端末で後から修正')
    expect(await db.trades.get(added.id)).toBeDefined()
    expect(await db.exits.count()).toBe(2)

    // 同じバックアップをもう一度統合しても増えない
    expect(await restoreBackup(db, 'production', await parseBackup(old.json), 'merge')).toEqual({ added: 0, updated: 0, unchanged: 2, total: 3 })
  })

  it('統合では、バックアップの方が新しい取引を決済ごと更新する', async () => {
    const { first } = await seed(db)
    const old = await buildBackup(db, 'production')
    await vi.waitUntil(async () => new Date().toISOString() > (await db.trades.get(first.id))!.updatedAt)
    await registerExit(db, newId(), first.id, exitInput({ qty: 100, memo: '最後の決済' }))
    const latest = await buildBackup(db, 'production')

    const other = openTestDatabase()
    await restoreBackup(other, 'production', await parseBackup(old.json), 'replace')
    expect(await restoreBackup(other, 'production', await parseBackup(latest.json), 'merge')).toMatchObject({ added: 0, updated: 1, unchanged: 1 })
    expect(await contents(other)).toEqual(await contents(db))
    other.close()
  })

  it('復元の途中で失敗しても、既存データは一切変わらない', async () => {
    await seed(db)
    const other = openTestDatabase()
    await registerTrade(other, newId(), tradeInput({ code: '9984', reason: '消えてはいけない' }))
    const before = await contents(other)
    const backup = await parseBackup((await buildBackup(db, 'production')).json)

    const add = IDBObjectStore.prototype.add
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'exits') throw new DOMException('full', 'QuotaExceededError')
      return add.apply(this, args)
    })
    await expect(restoreBackup(other, 'production', backup, 'replace')).rejects.toThrow()
    vi.restoreAllMocks()
    expect(await contents(other)).toEqual(before)
    other.close()
  })

  it('置き換えの直前に復元ポイントを作り、元の状態へ戻せる', async () => {
    await seed(db)
    const { json } = await buildBackup(db, 'production')
    await registerTrade(db, newId(), tradeInput({ code: '9984' }))
    const before = await contents(db)

    await restoreBackup(db, 'production', await parseBackup(json), 'replace')
    expect(await db.trades.count()).toBe(2)
    const [snapshot] = await listSnapshots(db)
    expect(snapshot).toMatchObject({ trades: 3, reason: '置き換え復元の前' })
    await restoreSnapshot(db, 'production', snapshot!.id)
    expect(await contents(db)).toEqual(before)
  })
})

describe('テストデータと本番データの分離', () => {
  it('データベース名が異なり、テストのバックアップは本番へ復元できない', async () => {
    expect(databaseName('test')).not.toBe(databaseName('production'))
    await seed(db)
    const testBackup = await parseBackup((await buildBackup(db, 'test')).json)
    await expect(restoreBackup(db, 'production', testBackup, 'merge')).rejects.toThrow('本番データには復元できません')
  })
})

describe('アプリ更新後のデータ維持', () => {
  it('データベースの版が上がっても、既存の取引・決済・下書き・設定が残る', async () => {
    const name = db.name
    await seed(db)
    await updateSettings(db, { riskLimit: 4000 })
    await db.drafts.put({ key: 'entry', data: { recordId: newId(), form: { code: '8306' } }, savedAt: new Date().toISOString() })
    const before = await contents(db)
    db.close()

    // 将来の版（索引と項目の追加）を想定した更新
    const next = createDatabase(name)
    next
      .version(DATABASE_VERSION + 1)
      .stores({ trades: 'id, entryAt, code, side, updatedAt, strategy' })
      .upgrade((tx) => tx.table('trades').toCollection().modify({ strategy: '' }))
    const after = await contents(next)
    expect(after.trades).toEqual(before.trades.map((t) => ({ ...t, strategy: '' })))
    expect(after.exits).toEqual(before.exits)
    expect((await readSettings(next)).riskLimit).toBe(4000)
    expect(await next.drafts.get('entry')).toBeDefined()
    next.close()
    await Dexie.delete(name)
  })
})
