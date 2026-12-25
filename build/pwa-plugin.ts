import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Plugin } from 'vite'

const TEMPLATE = path.join(import.meta.dirname, 'sw-template.js')

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')

const toLf = (text: string) => text.replaceAll('\r\n', '\n')

/** ソースの改行コード（Windowsか、それ以外か）に関係なく、いつも同じ成果物になるようにする */
export function normalizeLineEndings(): Plugin {
  return {
    name: 'margin-trade-app:line-endings',
    apply: 'build',
    enforce: 'pre',
    transform: (code) => (code.includes('\r\n') ? { code: toLf(code), map: null } : null),
    transformIndexHtml: { order: 'pre', handler: toLf },
  }
}

/** そのままコピーされる public のファイルも、改行をLFに揃えてから内容のハッシュを計算する */
async function readNormalized(file: string): Promise<Uint8Array> {
  const data = await readFile(file)
  if (!/\.(js|svg|webmanifest)$/.test(file) || !data.includes('\r\n')) return data
  const text = toLf(data.toString('utf8'))
  await writeFile(file, text)
  return Buffer.from(text)
}

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name)
      return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full).replaceAll('\\', '/')]
    }),
  )
  return nested.flat().sort()
}

/** 出力済みファイルの一覧とハッシュを埋め込んだ sw.js を生成する */
export function precacheServiceWorker(): Plugin {
  let outDir = 'dist'
  return {
    name: 'margin-trade-app:service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    async closeBundle() {
      const files = (await listFiles(outDir)).filter((file) => file !== 'sw.js' && !file.endsWith('.map') && !file.startsWith('.'))
      const entries = await Promise.all(
        files.map(async (file) => ({ url: `./${file}`, sha256: sha256(await readNormalized(path.join(outDir, file))) })),
      )
      const template = toLf(await readFile(TEMPLATE, 'utf8'))
      // 内容が同じなら同じIDになるので、無意味な更新通知は出ない
      const buildId = sha256(template + JSON.stringify(entries)).slice(0, 12)
      const source = template
        .replace("'__BUILD_ID__'", JSON.stringify(buildId))
        .replace('[/* __PRECACHE__ */]', JSON.stringify(entries, null, 2))
      if (source.includes("'__BUILD_ID__'") || source.includes('/* __PRECACHE__ */')) {
        throw new Error('sw-template.js の置き換えに失敗しました')
      }
      await writeFile(path.join(outDir, 'sw.js'), source)
    },
  }
}

const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/** 取引データが外部へ送信されないことをブラウザ側でも保証する（開発時はViteのHMRと競合するため付けない） */
export function contentSecurityPolicy(): Plugin {
  return {
    name: 'margin-trade-app:csp',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}
