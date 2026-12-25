import { execSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync } from 'node:fs'

/** 公開用の成果物。テストではこれを「今の版」として配信する */
export const CURRENT_BUILD = 'docs'
export const NEXT_BUILD = 'e2e/.tmp/next'
export const NEXT_VERSION = '9.9.9'
export const LATER_BUILD = 'e2e/.tmp/later'
export const LATER_VERSION = '10.0.0'
/** sw.js だけが新しく、ほかのファイルが古い状態（公開直後に配信がずれた場合） */
export const BROKEN_BUILD = 'e2e/.tmp/broken'

const build = (directory: string, version: string) =>
  execSync(`npx vite build --outDir ${directory} --emptyOutDir --logLevel error`, {
    env: { ...process.env, APP_VERSION: version },
    stdio: 'inherit',
  })

/** 更新テストのため、バージョンだけが違う成果物を用意する */
export default function setup(): void {
  if (!existsSync(`${CURRENT_BUILD}/sw.js`)) throw new Error('先に npm run build を実行してください')
  build(NEXT_BUILD, NEXT_VERSION)
  build(LATER_BUILD, LATER_VERSION)
  cpSync(CURRENT_BUILD, BROKEN_BUILD, { recursive: true })
  copyFileSync(`${NEXT_BUILD}/sw.js`, `${BROKEN_BUILD}/sw.js`)
}
