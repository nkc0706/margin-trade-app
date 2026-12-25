import { defineConfig, devices } from '@playwright/test'

/*
 * 実ブラウザでの確認。公開用の docs を GitHub Pages と同じ「/リポジトリ名/」配下で配信して試す。
 * 既定ではPCに入っている Edge を使う。別のブラウザを使う場合は E2E_CHANNEL=chrome のように指定する。
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  globalSetup: './e2e/setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    ...devices['iPhone 14'],
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'edge', use: { browserName: 'chromium', channel: process.env.E2E_CHANNEL ?? 'msedge' } },
    // iPhoneのSafariと同じ系統のエンジン。初回だけ npx playwright install webkit が必要
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
})
