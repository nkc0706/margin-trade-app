import { useSyncExternalStore } from 'react'
import { AppError } from '../data/errors.ts'
import { flushPending } from './lifecycle.ts'

/*
 * Service Worker の登録と、利用者の操作による更新。
 *
 * 新しい版は裏でダウンロードして待機させ、使っている途中では切り替えない。「更新する」を選ぶと、
 * 入力中の下書きを保存できたことを確かめてから切り替えるので、更新で入力内容が失われることはない。
 */

export type OfflineStatus = { kind: 'unsupported' } | { kind: 'preparing' } | { kind: 'ready'; buildId: string }

let registration: ServiceWorkerRegistration | null = null
let updateReady = false
const listeners = new Set<() => void>()

function announceUpdate() {
  if (!registration?.waiting || !navigator.serviceWorker.controller || updateReady) return
  updateReady = true
  for (const listener of listeners) listener()
}

export const useUpdateReady = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => updateReady,
  )

const CHECK_INTERVAL_MS = 30 * 60 * 1000
let lastCheck = 0

export async function startServiceWorker(): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker

  // 初回インストール時にも controllerchange が起きるが、そのときは読み込み直す必要がない
  let controlled = container.controller !== null
  let reloading = false
  container.addEventListener('controllerchange', () => {
    if (!controlled) {
      controlled = true
      return
    }
    if (reloading) return
    reloading = true
    void flushPending().then((saved) => {
      // 別のタブで更新された場合など。入力を保存できないうちは読み込み直さず、画面に残しておく
      if (saved) location.reload()
      else reloading = false
    })
  })

  try {
    registration = await container.register('./sw.js')
  } catch (error) {
    console.error('Service Worker を登録できませんでした', error)
    return
  }
  lastCheck = Date.now()
  announceUpdate()
  const track = (worker: ServiceWorker | null | undefined) =>
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') announceUpdate()
    })
  // 開いた時点ですでにダウンロード中の版は updatefound が起きないため、ここで見守る
  track(registration.installing)
  registration.addEventListener('updatefound', () => track(registration?.installing))

  // ホーム画面アプリは起動したまま何日も残るため、前面に戻ったときにも更新を確認する
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < CHECK_INTERVAL_MS) return
    void checkForUpdate().catch(() => undefined)
  })
}

/** 新しい版が見つかれば true。オフラインなどで確認できなければ例外 */
export async function checkForUpdate(): Promise<boolean> {
  if (!registration) return false
  lastCheck = Date.now()
  await registration.update()
  return registration.installing !== null || registration.waiting !== null
}

export async function applyUpdate(): Promise<void> {
  if (!(await flushPending())) {
    throw new AppError('入力中の内容を保存できないため、更新を中止しました。端末の空き容量を確認し、入力中の取引を登録してから、もう一度お試しください。')
  }
  if (registration?.waiting) registration.waiting.postMessage({ type: 'SKIP_WAITING' })
  else location.reload()
}

/** アプリ本体が端末に保存済みで、通信なしで起動できるかどうか */
export async function readOfflineStatus(): Promise<OfflineStatus> {
  if (!('serviceWorker' in navigator)) return { kind: 'unsupported' }
  const worker = (await navigator.serviceWorker.getRegistration())?.active
  if (!worker) return { kind: 'preparing' }
  const reply = await new Promise<{ buildId: string; cached: number; total: number } | null>((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => resolve(null), 3000)
    channel.port1.onmessage = (event) => {
      clearTimeout(timer)
      resolve(event.data)
    }
    worker.postMessage({ type: 'STATUS' }, [channel.port2])
  })
  return reply && reply.cached >= reply.total ? { kind: 'ready', buildId: reply.buildId } : { kind: 'preparing' }
}
