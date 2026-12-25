import type { AppDatabase, DraftRecord, RevisionAction, RevisionRecord } from '../data/database.ts'
import { DATABASE_VERSION } from '../data/database.ts'
import type { Environment } from '../data/environment.ts'
import { AppError, withReconnect } from '../data/errors.ts'
import type { AppSettings } from '../data/settings.ts'
import { parseSettings, readSettings, updateSettings } from '../data/settings.ts'
import { groupBy } from '../domain/calc.ts'
import { isTimestamp } from '../domain/dates.ts'
import { assertConsistent, parseExit, parseTrade } from '../domain/records.ts'
import type { Timestamp, TradeBundle } from '../domain/types.ts'
import { canonicalJson, sha256Hex } from './checksum.ts'

/*
 * 全データのJSONバックアップと復元。
 *
 * 復元は次の順で行い、どの段階で失敗しても既存データは変わらない。
 *   1. 形式・版・チェックサム・全レコードの内容を検証する
 *   2. 現在の全データを「復元ポイント」として端末内に保存する
 *   3. 1つのトランザクションで書き込む（失敗したら全体が取り消される）
 */

const FORMAT = 'margin-trade-manager-backup'
/** バックアップの構造を変えたら1つ増やし、parseBackup に旧版からの変換を追加する */
export const FORMAT_VERSION = 1

/** 端末に残す復元ポイントの数 */
const SNAPSHOT_LIMIT = 5

type Revision = Omit<RevisionRecord, 'seq'>

export interface ParsedBackup {
  exportedAt: Timestamp
  appVersion: string
  environment: Environment
  bundles: TradeBundle[]
  settings: AppSettings
  revisions: Revision[]
  drafts: DraftRecord[]
}

export interface BackupFile {
  json: string
  exportedAt: Timestamp
  trades: number
  exits: number
}

export async function buildBackup(db: AppDatabase, environment: Environment): Promise<BackupFile> {
  const data = await withReconnect(db, () =>
    db.transaction('r', [db.trades, db.exits, db.settings, db.revisions, db.drafts], async () => ({
      trades: await db.trades.orderBy('entryAt').toArray(),
      exits: await db.exits.orderBy('exitAt').toArray(),
      settings: await readSettings(db),
      revisions: (await db.revisions.orderBy('seq').toArray()).map(({ seq: _, ...revision }) => revision),
      drafts: await db.drafts.toArray(),
    })),
  )
  const exportedAt = new Date().toISOString()
  const content = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    appVersion: __APP_VERSION__,
    databaseVersion: DATABASE_VERSION,
    environment,
    exportedAt,
    counts: { trades: data.trades.length, exits: data.exits.length },
    data,
  }
  // テスト用かどうかなどの情報も書き換えに気付けるよう、チェックサムはファイル全体を対象にする
  const backup = { ...content, checksum: { algorithm: 'SHA-256', value: await sha256Hex(canonicalJson(content)) } }
  const json = JSON.stringify(backup, null, 1)
  // 復元できないバックアップを渡してしまわないよう、作った直後に復元時と同じ検証を通す
  await parseBackup(json)
  return { json, exportedAt, trades: data.trades.length, exits: data.exits.length }
}

const broken = (detail: string) => new AppError(`バックアップを読み込めません。${detail}`)

const listOf = (value: unknown, label: string): unknown[] => {
  if (!Array.isArray(value)) throw broken(`${label}のデータがありません。`)
  return value
}

function parseEach<T>(values: unknown[], label: string, parse: (value: unknown) => T): T[] {
  return values.map((value, index) => {
    try {
      return parse(value)
    } catch (error) {
      throw broken(`${label}の${index + 1}件目が正しくありません（${error instanceof Error ? error.message : String(error)}）。`)
    }
  })
}

function assertUnique(ids: string[], label: string) {
  if (new Set(ids).size !== ids.length) throw broken(`${label}のIDが重複しています。`)
}

const REVISION_ACTIONS: RevisionAction[] = ['edit-trade', 'delete-trade', 'edit-exit', 'delete-exit', 'revert']

function parseRevision(value: unknown): Revision {
  const raw = value as Partial<Revision> | null
  if (!raw || !isTimestamp(raw.at) || !REVISION_ACTIONS.includes(raw.action as RevisionAction) || !raw.before) {
    throw new AppError('修正履歴の形式が正しくありません')
  }
  const before = { trade: parseTrade(raw.before.trade), exits: listOf(raw.before.exits, '修正履歴の決済').map(parseExit) }
  return { tradeId: before.trade.id, at: raw.at, action: raw.action as RevisionAction, before }
}

export async function parseBackup(json: string): Promise<ParsedBackup> {
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(json) as Record<string, unknown>
  } catch {
    throw broken('ファイルが途中で切れているか、JSON形式ではありません。')
  }
  if (raw?.format !== FORMAT) throw broken('このアプリで作成したバックアップファイルではありません。')
  if (typeof raw.formatVersion !== 'number' || raw.formatVersion < 1) throw broken('バックアップの版が不明です。')
  if (raw.formatVersion > FORMAT_VERSION) {
    throw broken('より新しい版のアプリで作成されています。アプリを更新してから復元してください。')
  }
  const { checksum, ...content } = raw
  const expected = (checksum as { value?: unknown } | undefined)?.value
  const data = raw.data as Record<string, unknown> | undefined
  if (!data || typeof expected !== 'string') throw broken('データまたはチェックサムがありません。')
  if ((await sha256Hex(canonicalJson(content))) !== expected) {
    throw broken('チェックサムが一致しません。ファイルが壊れているか、内容が書き換えられています。')
  }
  const { environment, exportedAt } = raw
  if (environment !== 'production' && environment !== 'test') throw broken('本番とテストのどちらのデータか分かりません。')
  if (!isTimestamp(exportedAt)) throw broken('作成日時が正しくありません。')

  const trades = parseEach(listOf(data.trades, '取引'), '取引', parseTrade)
  const exits = parseEach(listOf(data.exits, '決済'), '決済', parseExit)
  assertUnique(trades.map((t) => t.id), '取引')
  assertUnique(exits.map((e) => e.id), '決済')

  const exitsByTrade = groupBy(exits, (e) => e.tradeId)
  const bundles = trades.map((trade) => ({ trade, exits: exitsByTrade.get(trade.id) ?? [] }))
  const known = new Set(trades.map((t) => t.id))
  if (exits.some((e) => !known.has(e.tradeId))) throw broken('対応する取引のない決済データがあります。')
  for (const bundle of bundles) {
    try {
      assertConsistent(bundle)
    } catch (error) {
      throw broken(error instanceof Error ? `${error.message}。` : '')
    }
  }

  const drafts = listOf(data.drafts ?? [], '下書き').filter(
    (d): d is DraftRecord =>
      typeof d === 'object' && d !== null && typeof (d as DraftRecord).key === 'string' && isTimestamp((d as DraftRecord).savedAt),
  )
  return {
    exportedAt,
    appVersion: String(raw.appVersion ?? ''),
    environment,
    bundles,
    settings: parseSettings(data.settings),
    revisions: parseEach(listOf(data.revisions ?? [], '修正履歴'), '修正履歴', parseRevision),
    drafts,
  }
}

/** テスト用データが本番データへ混ざることを防ぐ（本番のバックアップをテスト環境で試すのは可） */
export function assertRestorable(backup: ParsedBackup, environment: Environment): void {
  if (backup.environment === 'test' && environment === 'production') {
    throw new AppError('テストモードで作成したバックアップは、本番データには復元できません。')
  }
}

export interface MergePlan {
  /** 端末に無い取引 */
  add: TradeBundle[]
  /** 両方にあり、バックアップの方が新しい取引 */
  update: TradeBundle[]
  /** 内容が同じ取引の数 */
  same: number
  /** 両方にあり、端末の方が新しい（端末側を残す）取引の数 */
  keep: number
}

const bundleKey = ({ trade, exits }: TradeBundle) =>
  canonicalJson({ trade, exits: exits.toSorted((a, b) => a.id.localeCompare(b.id)) })

/** 取引IDで突き合わせる。取引と決済を一体で扱うので、数量の矛盾した状態には混ざらない */
export function planMerge(current: TradeBundle[], incoming: TradeBundle[]): MergePlan {
  const local = new Map(current.map((bundle) => [bundle.trade.id, bundle]))
  const plan: MergePlan = { add: [], update: [], same: 0, keep: 0 }
  for (const bundle of incoming) {
    const mine = local.get(bundle.trade.id)
    if (!mine) plan.add.push(bundle)
    else if (bundleKey(mine) === bundleKey(bundle)) plan.same++
    else if (bundle.trade.updatedAt > mine.trade.updatedAt) plan.update.push(bundle)
    else plan.keep++
  }
  return plan
}

export async function loadBundles(db: AppDatabase): Promise<TradeBundle[]> {
  return db.transaction('r', db.trades, db.exits, async () => {
    const exits = groupBy(await db.exits.toArray(), (e) => e.tradeId)
    return (await db.trades.toArray()).map((trade) => ({ trade, exits: exits.get(trade.id) ?? [] }))
  })
}

export type RestoreMode = 'merge' | 'replace'

export interface RestoreSummary {
  added: number
  updated: number
  unchanged: number
  /** 復元後に端末にある取引数 */
  total: number
}

export async function restoreBackup(
  db: AppDatabase,
  environment: Environment,
  backup: ParsedBackup,
  mode: RestoreMode,
): Promise<RestoreSummary> {
  assertRestorable(backup, environment)
  await createSnapshot(db, environment, mode === 'replace' ? '置き換え復元の前' : '統合復元の前')
  return withReconnect(db, () =>
    db.transaction('rw', [db.trades, db.exits, db.revisions, db.settings, db.drafts], () =>
      mode === 'replace' ? replaceAll(db, backup) : mergeInto(db, backup),
    ),
  )
}

async function replaceAll(db: AppDatabase, backup: ParsedBackup): Promise<RestoreSummary> {
  const { lastBackupAt } = await readSettings(db)
  await Promise.all([db.trades.clear(), db.exits.clear(), db.revisions.clear()])
  await db.trades.bulkAdd(backup.bundles.map((b) => b.trade))
  await db.exits.bulkAdd(backup.bundles.flatMap((b) => b.exits))
  await db.revisions.bulkAdd(backup.revisions)
  // 最終バックアップ日時はこの端末の状態を表すので引き継がない
  await updateSettings(db, { ...backup.settings, lastBackupAt })
  await restoreDrafts(db, backup.drafts)
  const total = await db.trades.count()
  return { added: total, updated: 0, unchanged: 0, total }
}

/** 端末で入力中の下書きは消さない。無くなった取引に対する下書きだけを片付ける */
async function restoreDrafts(db: AppDatabase, drafts: DraftRecord[]) {
  const existing = new Set(await db.drafts.toCollection().primaryKeys())
  await db.drafts.bulkAdd(drafts.filter((d) => !existing.has(d.key)))
  const owners = new Set([...(await db.trades.toCollection().primaryKeys()), ...(await db.exits.toCollection().primaryKeys())])
  await db.drafts.filter((d) => d.key.includes(':') && !owners.has(d.key.slice(d.key.indexOf(':') + 1))).delete()
}

async function mergeInto(db: AppDatabase, backup: ParsedBackup): Promise<RestoreSummary> {
  const plan = planMerge(await loadBundles(db), backup.bundles)
  await db.exits.where('tradeId').anyOf(plan.update.map((b) => b.trade.id)).delete()
  const incoming = [...plan.add, ...plan.update]
  await db.trades.bulkPut(incoming.map((b) => b.trade))
  await db.exits.bulkAdd(incoming.flatMap((b) => b.exits))

  const revisionKey = (r: Revision) => `${r.tradeId}|${r.at}|${r.action}`
  const taken = new Set(incoming.map((b) => b.trade.id))
  const known = new Set((await db.revisions.toArray()).map(revisionKey))
  await db.revisions.bulkAdd(backup.revisions.filter((r) => taken.has(r.tradeId) && !known.has(revisionKey(r))))

  return {
    added: plan.add.length,
    updated: plan.update.length,
    unchanged: plan.same + plan.keep,
    total: await db.trades.count(),
  }
}

// ---------------------------------------------------------------- 復元ポイント

/** 大きな変更の直前に、全データの控えを端末内へ保存する */
export async function createSnapshot(db: AppDatabase, environment: Environment, reason: string): Promise<void> {
  const { json, exportedAt, trades, exits } = await buildBackup(db, environment)
  await withReconnect(db, () =>
    db.transaction('rw', db.snapshots, async () => {
      await db.snapshots.add({ createdAt: exportedAt, reason, trades, exits, json })
      const ids = await db.snapshots.orderBy('id').primaryKeys()
      await db.snapshots.bulkDelete(ids.slice(0, Math.max(0, ids.length - SNAPSHOT_LIMIT)))
    }),
  )
}

export interface SnapshotSummary {
  id: number
  createdAt: Timestamp
  reason: string
  trades: number
  exits: number
}

export async function listSnapshots(db: AppDatabase): Promise<SnapshotSummary[]> {
  const snapshots = await db.snapshots.orderBy('id').reverse().toArray()
  return snapshots.map(({ json: _, ...summary }) => summary)
}

export async function restoreSnapshot(db: AppDatabase, environment: Environment, id: number): Promise<RestoreSummary> {
  const snapshot = await db.snapshots.get(id)
  if (!snapshot) throw new AppError('復元ポイントが見つかりません。')
  return restoreBackup(db, environment, await parseBackup(snapshot.json), 'replace')
}
