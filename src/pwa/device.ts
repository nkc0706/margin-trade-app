/** ホーム画面に追加したアプリとして開いているか */
export const isStandalone = (): boolean => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches

/** iPadOS は Mac と名乗るため、タッチの有無で見分ける */
export const isIos = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)

export interface StorageStatus {
  /** ブラウザの自動整理で消されない設定になっているか。確認できない環境では null */
  persisted: boolean | null
  usedBytes: number | null
}

/** 容量不足時などにブラウザが自動でデータを消さないよう求める */
export async function requestPersistence(): Promise<void> {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist()
  } catch {
    /* 拒否されても保存自体はできる */
  }
}

export async function readStorageStatus(): Promise<StorageStatus> {
  try {
    const [persisted, estimate] = await Promise.all([navigator.storage?.persisted?.() ?? null, navigator.storage?.estimate?.() ?? null])
    return { persisted, usedBytes: estimate?.usage ?? null }
  } catch {
    return { persisted: null, usedBytes: null }
  }
}
