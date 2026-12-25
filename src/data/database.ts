import Dexie from 'dexie'
import type { EntityTable } from 'dexie'
import type { Exit, Timestamp, Trade, TradeBundle } from '../domain/types.ts'

export interface DraftRecord {
  key: string
  data: unknown
  savedAt: Timestamp
}

export interface SettingRecord {
  key: string
  value: unknown
}

export type RevisionAction = 'edit-trade' | 'delete-trade' | 'edit-exit' | 'delete-exit' | 'revert'

/** 修正・削除の直前の内容。修正履歴の表示と、誤操作からの復旧に使う */
export interface RevisionRecord {
  seq: number
  tradeId: string
  at: Timestamp
  action: RevisionAction
  before: TradeBundle
}

/** 復元・取り込みなど大きな変更の直前に自動保存する全データの控え */
export interface SnapshotRecord {
  id: number
  createdAt: Timestamp
  reason: string
  trades: number
  exits: number
  json: string
}

export type AppDatabase = Dexie & {
  trades: EntityTable<Trade, 'id'>
  exits: EntityTable<Exit, 'id'>
  drafts: EntityTable<DraftRecord, 'key'>
  settings: EntityTable<SettingRecord, 'key'>
  revisions: EntityTable<RevisionRecord, 'seq'>
  snapshots: EntityTable<SnapshotRecord, 'id'>
}

export const DATABASE_VERSION = 1

/**
 * データベースのバージョン管理。
 *
 * 項目や索引を変えるときは、既存の version(n) を書き換えずに version(n + 1) を追加し、
 * 必要なら upgrade() で既存データを変換する。過去の version を残しておけば、
 * どの版から更新しても順番に適用され、既存データは維持される。
 */
export function createDatabase(name: string): AppDatabase {
  // 端末の電源断などに備え、ディスクへの書き込み完了を待ってから保存成功とみなす
  const db = new Dexie(name, { chromeTransactionDurability: 'strict' }) as AppDatabase
  db.version(1).stores({
    trades: 'id, entryAt, code, side, updatedAt',
    exits: 'id, tradeId, exitAt',
    drafts: 'key',
    settings: 'key',
    revisions: '++seq, tradeId, at',
    snapshots: '++id, createdAt',
  })
  return db
}
