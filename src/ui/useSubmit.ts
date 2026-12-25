import { useCallback, useRef, useState } from 'react'
import { describeError } from '../data/errors.ts'

export interface Submission {
  busy: boolean
  error: string | null
  clearError: () => void
  /** 実行中にもう一度呼ばれても無視する。成功したら true */
  run: (operation: () => Promise<void>) => Promise<boolean>
}

/**
 * 保存ボタンの共通処理。二重タップの2回目は、画面の更新を待たずにここで止める
 * （万一すり抜けても、同じIDの登録はデータベース側で拒否される）。
 */
export function useSubmit(): Submission {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (running.current) return false
    running.current = true
    setBusy(true)
    setError(null)
    try {
      await operation()
      return true
    } catch (reason) {
      setError(describeError(reason))
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [])

  return { busy, error, run, clearError: useCallback(() => setError(null), []) }
}
