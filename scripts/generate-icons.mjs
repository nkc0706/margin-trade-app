/*
 * public/icons/icon.svg から、ホーム画面用のPNGアイコンを作り直す（npm run icons）。
 * 図柄を変えたときだけ実行すればよい。描画にはPCに入っている Edge を使う。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from '@playwright/test'

const directory = path.join(import.meta.dirname, '..', 'public', 'icons')
const svg = await readFile(path.join(directory, 'icon.svg'), 'utf8')
// iOSとAndroidは角丸を自動で付けるため、PNGは四隅まで塗りつぶした正方形にする
const square = svg.replace('rx="112"', 'rx="0"')

const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'msedge' })
const page = await browser.newPage()
for (const [name, size] of [
  ['apple-touch-icon', 180],
  ['icon-192', 192],
  ['icon-512', 512],
  ['icon-maskable-512', 512],
]) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${square}`)
  await page.screenshot({ path: path.join(directory, `${name}.png`) })
  console.log(`${name}.png (${size}x${size})`)
}
await browser.close()
