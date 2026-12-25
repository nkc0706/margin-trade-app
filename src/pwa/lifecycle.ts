/*
 * アプリが裏に回る・閉じる・更新される直前に、書き込み待ちの下書きを確実に保存するための仕組み。
 */

/** 書き込み待ちの内容を保存する。入力内容が端末に残っていれば true */
type Flush = () => Promise<boolean>

const pending = new Set<Flush>()

/** 保存処理を登録する。戻り値を呼ぶと解除 */
export function registerFlush(flush: Flush): () => void {
  pending.add(flush)
  return () => {
    pending.delete(flush)
  }
}

/** 入力中の内容をすべて保存できたら true。false のまま画面を読み込み直すと入力が失われる */
export async function flushPending(): Promise<boolean> {
  const results = await Promise.all([...pending].map((flush) => flush().catch(() => false)))
  return results.every(Boolean)
}

export function watchPageLifecycle(): void {
  // iOS は終了時に pagehide を送らないことがあるため、裏に回った時点でも保存する
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushPending()
  })
  window.addEventListener('pagehide', () => void flushPending())
}
