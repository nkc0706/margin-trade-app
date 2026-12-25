// @ts-check
/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />

/*
 * アプリ本体のオフラインキャッシュを担当する Service Worker。
 * 取引データ（IndexedDB）には一切触れない。
 *
 * ビルド時に build/pwa-plugin.ts が __BUILD_ID__ と __PRECACHE__ を置き換える。
 * 新しい版は「待機」状態で止まり、アプリを使っている途中で勝手に切り替わることはない。
 * 画面で更新を選ぶか、アプリを完全に終了して開き直したときに切り替わる。
 */

const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self))

const BUILD_ID = '__BUILD_ID__'
/** @type {{ url: string, sha256: string }[]} */
const PRECACHE = [/* __PRECACHE__ */]

const CACHE_PREFIX = 'margin-trade-app:'
const CACHE_NAME = CACHE_PREFIX + BUILD_ID

/** @param {string} url */
const absolute = (url) => new URL(url, sw.location.href).href
const INDEX_URL = absolute('./index.html')

/** @param {ArrayBuffer} buffer */
const toHex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

/**
 * 配信途中の新旧ファイル混在を取り込むとオフラインで起動不能になるため、内容まで照合する。
 * @param {ArrayBuffer} body
 * @param {string} sha256
 */
const matches = async (body, sha256) => toHex(await crypto.subtle.digest('SHA-256', body)) === sha256

/**
 * 前の版から変わっていないファイルは、ダウンロードせずに引き継ぐ。
 * @param {Cache} cache
 * @param {{ url: string, sha256: string }} entry
 */
async function precacheOne(cache, entry) {
  const url = absolute(entry.url)
  const previous = await caches.match(url)
  if (previous && (await matches(await previous.clone().arrayBuffer(), entry.sha256))) {
    await cache.put(url, previous)
    return
  }
  const response = await fetch(new Request(url, { cache: 'reload' }))
  if (!response.ok) throw new Error(`${entry.url}: HTTP ${response.status}`)
  const body = await response.arrayBuffer()
  if (!(await matches(body, entry.sha256))) throw new Error(`${entry.url}: 配信ファイルの内容が一致しません`)
  const type = response.headers.get('Content-Type') ?? 'application/octet-stream'
  await cache.put(url, new Response(body, { headers: { 'Content-Type': type } }))
}

async function precacheAll() {
  const cache = await caches.open(CACHE_NAME)
  try {
    await Promise.all(PRECACHE.map((entry) => precacheOne(cache, entry)))
    // 保存中にほかの版の後片付けで消されていないか、名前から開き直して確かめる
    const saved = await (await caches.open(CACHE_NAME)).keys()
    if (saved.length < PRECACHE.length) throw new Error('アプリの保存が完了しませんでした')
  } catch (error) {
    await caches.delete(CACHE_NAME)
    throw error
  }
}

/**
 * 使い終わった版のキャッシュを消す。ほかの版が準備中・待機中のときは、その版のキャッシュを
 * 巻き込まないよう何もしない（次に切り替わった版がまとめて片付ける）。
 */
async function removeOldCaches() {
  // 名前を集めた後に始まった準備は対象に入らないので、必ずこの順で確認する
  const names = await caches.keys()
  if (sw.registration.installing || sw.registration.waiting) return
  await Promise.all(
    names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name)),
  )
}

/** @param {Request} request */
async function respond(request) {
  const cache = await caches.open(CACHE_NAME)
  const key = request.mode === 'navigate' ? INDEX_URL : request.url
  const cached = await cache.match(key, { ignoreSearch: true, ignoreVary: true })
  return cached ?? fetch(request)
}

async function status() {
  const cache = await caches.open(CACHE_NAME)
  const keys = await cache.keys()
  return { buildId: BUILD_ID, cached: keys.length, total: PRECACHE.length }
}

sw.addEventListener('install', (event) => {
  event.waitUntil(precacheAll())
})

sw.addEventListener('activate', (event) => {
  event.waitUntil(removeOldCaches().then(() => sw.clients.claim()))
})

sw.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  if (new URL(request.url).origin !== sw.location.origin) return
  event.respondWith(respond(request))
})

sw.addEventListener('message', (event) => {
  const type = event.data?.type
  if (type === 'SKIP_WAITING') {
    event.waitUntil(sw.skipWaiting())
  } else if (type === 'STATUS') {
    const port = event.ports[0]
    event.waitUntil(status().then((value) => port?.postMessage(value)))
  }
})
