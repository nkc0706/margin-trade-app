import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
}

export const BASE_PATH = '/margin-trade-app/'

export interface StaticSite {
  url: string
  /** 配信するフォルダーを切り替える（新しい版の公開を再現する） */
  publish: (directory: string) => void
  /** 条件に合うファイルの応答を止める。戻り値を呼ぶと再開する（通信の遅い状態を再現する） */
  hold: (matches: (file: string) => boolean) => () => void
  close: () => Promise<void>
}

/** GitHub Pages と同じく、サブパス配下で静的ファイルだけを返すサーバー */
export async function serveSite(initialDirectory: string): Promise<StaticSite> {
  let directory = path.resolve(initialDirectory)
  let gate: { matches: (file: string) => boolean; opened: Promise<void> } | null = null
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')
    if (!pathname.startsWith(BASE_PATH)) {
      response.writeHead(404).end()
      return
    }
    const relative = decodeURIComponent(pathname.slice(BASE_PATH.length)) || 'index.html'
    const file = path.join(directory, relative)
    if (gate?.matches(relative)) await gate.opened
    try {
      if (!file.startsWith(directory)) throw new Error('範囲外')
      const body = await readFile(file)
      response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' })
      response.end(body)
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/html' }).end('404')
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    // Service Worker は安全な接続（HTTPS か localhost）でしか動かない
    url: `http://localhost:${port}${BASE_PATH}`,
    publish: (next) => {
      directory = path.resolve(next)
    },
    hold: (matches) => {
      let open = () => {}
      gate = { matches, opened: new Promise((resolve) => (open = resolve)) }
      return () => {
        gate = null
        open()
      }
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
