import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { contentSecurityPolicy, normalizeLineEndings, precacheServiceWorker } from './build/pwa-plugin.ts'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  // GitHub Pages の「/リポジトリ名/」配下でも、独自ドメイン直下でも同じ成果物で動くよう相対パスにする
  base: './',
  plugins: [normalizeLineEndings(), react(), contentSecurityPolicy(), precacheServiceWorker()],
  define: {
    // APP_VERSION は「新しい版への更新」をテストするときだけ指定する
    __APP_VERSION__: JSON.stringify(process.env.APP_VERSION ?? packageJson.version),
  },
  build: {
    // GitHub Pages の「ブランチから公開」で選べるフォルダー名に合わせる
    outDir: 'docs',
    // lightningcss のネイティブ版は Windows のアプリ制御でブロックされることがあるため使わない
    cssMinify: false,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      output: {
        // ライブラリは滅多に変わらないので分けておき、アプリ更新時の再ダウンロードを減らす
        codeSplitting: { groups: [{ name: 'vendor', test: /node_modules/ }] },
      },
    },
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    // Dexie は読み込まれた時点で IndexedDB を探すため、どのテストよりも先に用意する
    setupFiles: ['fake-indexeddb/auto'],
    // 端末のタイムゾーンに依存していないことを保証するため、あえて日本以外で実行する
    env: { TZ: 'America/New_York' },
  },
})
