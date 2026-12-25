import { RecordError } from '../domain/records.ts'
import type { AppDatabase } from './database.ts'

/** message をそのまま利用者へ見せてよいエラー */
export class AppError extends Error {
  override name = 'AppError'
}

/** Dexie は元のエラーを inner に包むことがあるため、原因の名前をすべてたどる */
function errorNames(error: unknown): string[] {
  const names: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth++) {
    const { name, inner } = current as { name?: unknown; inner?: unknown }
    if (typeof name === 'string') names.push(name)
    current = inner
  }
  return names
}

export function describeError(error: unknown): string {
  if (error instanceof AppError || error instanceof RecordError) return error.message
  const names = errorNames(error)
  const has = (name: string) => names.includes(name)
  if (has('QuotaExceededError')) {
    return '端末の空き容量が足りないため保存できませんでした。写真やアプリを整理して空き容量を増やしてから、もう一度お試しください。'
  }
  if (has('ConstraintError')) return 'すでに登録されているデータです。履歴を確認してください。'
  if (has('VersionError')) return 'より新しい版のアプリで作られたデータです。アプリを更新してください。'
  if (has('MissingAPIError') || has('SecurityError')) {
    return 'このブラウザではデータを保存できません。プライベートブラウズを終了し、ホーム画面に追加したアプリから開いてください。'
  }
  if (isConnectionLost(error)) return 'データベースとの接続が切れました。アプリを一度閉じて開き直してから、もう一度お試しください。'
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return `予期しないエラーが発生しました（${detail}）。`
}

function isConnectionLost(error: unknown): boolean {
  return errorNames(error).some((name) => ['DatabaseClosedError', 'InvalidStateError', 'UnknownError', 'OpenFailedError'].includes(name))
}

/**
 * iOS はアプリを長時間バックグラウンドに置くと IndexedDB の接続を切ることがある。
 * その場合だけ開き直して1回再試行する。operation は同じIDで書き込むため、再試行しても二重登録にならない。
 */
export async function withReconnect<T>(db: AppDatabase, operation: () => PromiseLike<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (!isConnectionLost(error)) throw error
    db.close({ disableAutoOpen: false })
    await db.open()
    return await operation()
  }
}
