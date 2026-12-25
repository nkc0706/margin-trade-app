import { useLayoutEffect, useSyncExternalStore } from 'react'

/*
 * URLの # 以降で画面を切り替える。静的ホスティングでもサーバー設定なしで動き、
 * iPhoneの端スワイプで前の画面へ戻れる。
 */

const listeners = new Set<() => void>()
const scrollPositions = new Map<string, number>()

const readPath = () => location.hash.replace(/^#/, '') || '/'

let current = readPath()
/** アプリ内で進んだ画面数。0なら「戻る」で外へ出てしまうため、代わりに親の画面へ移る */
let depth = 0
/** navigate() による移動か、ブラウザの戻る・進むかの区別 */
let forward = false
let scrollTarget = 0

history.scrollRestoration = 'manual'

window.addEventListener('hashchange', () => {
  const next = readPath()
  if (next === current) return
  if (!forward) depth = Math.max(0, depth - 1)
  scrollTarget = forward ? 0 : (scrollPositions.get(next) ?? 0)
  forward = false
  current = next
  for (const listener of listeners) listener()
})

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (path === current) {
    window.scrollTo({ top: 0 })
    return
  }
  scrollPositions.set(current, window.scrollY)
  forward = true
  if (options.replace) {
    location.replace(`#${path}`)
  } else {
    depth++
    location.hash = path
  }
}

export function goBack(parent: string): void {
  if (depth > 0) history.back()
  else navigate(parent, { replace: true })
}

export const usePath = (): string =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )

/** 画面を描画した直後に、新しい画面は先頭へ、戻った画面は元の位置へスクロールする */
export function useScrollRestoration(path: string): void {
  useLayoutEffect(() => {
    window.scrollTo({ top: scrollTarget })
  }, [path])
}
