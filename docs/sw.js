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

const BUILD_ID = "dd46be35a947"
/** @type {{ url: string, sha256: string }[]} */
const PRECACHE = [
  {
    "url": "./assets/index-9STT1OHm.js",
    "sha256": "3682f9690894455bca96b9be5c9de0a57a5deed8bcc19931d98c8120db8dd358"
  },
  {
    "url": "./assets/index-B5QLpR_G.css",
    "sha256": "18b3fc6adcebc0268ba20a765b3d07141a699fc6fc3cffd547f74864bc71e48a"
  },
  {
    "url": "./assets/rolldown-runtime-Dl_DZoUm.js",
    "sha256": "7a1c0346b11423c38dcbc809c9d58e8fe4ec9729b5485a68ba43b83bcbff0a89"
  },
  {
    "url": "./assets/vendor-BYj89Xqg.js",
    "sha256": "35c450bb2cc6e9a6dbe604eb2daf121990e09f3164e7f9bca939a28d3efbb502"
  },
  {
    "url": "./icons/apple-touch-icon.png",
    "sha256": "e2602c948dabaafcec53028472c52187bbf5f12bb28db5f836fafa36276059fd"
  },
  {
    "url": "./icons/icon-192.png",
    "sha256": "faee5dea6d9c59c78c84f2ede02478d2a4f26eec165fa2dc9111393564542bba"
  },
  {
    "url": "./icons/icon-512.png",
    "sha256": "30da6f8e2f1d08c9493bd03a0f91009b663eece680a0915a0fb9ffc6d8980d94"
  },
  {
    "url": "./icons/icon-maskable-512.png",
    "sha256": "30da6f8e2f1d08c9493bd03a0f91009b663eece680a0915a0fb9ffc6d8980d94"
  },
  {
    "url": "./icons/icon.svg",
    "sha256": "b422eaeca4ab95b518fb98ad51cd1fd4c3cdbeca0720291e48b3e1d3d35d77e8"
  },
  {
    "url": "./index.html",
    "sha256": "a181d0522bc24cbb90ba3469bf90cd0ee9982ee1cdd917024c4ba16972900c7e"
  },
  {
    "url": "./manifest.webmanifest",
    "sha256": "e23645abc857ebd8b1679613764bba025a92bd56cfa026659dfbd2dbc144fc25"
  },
  {
    "url": "./theme-init.js",
    "sha256": "6267ed448601526b782df3a730fb2c33cddf6501b2d1928f3335187153d0ddba"
  }
]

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
