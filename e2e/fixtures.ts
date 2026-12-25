import type { Page } from '@playwright/test'
import { expect, test as base } from '@playwright/test'
import { CURRENT_BUILD } from './setup.ts'
import type { StaticSite } from './site.ts'
import { serveSite } from './site.ts'

export { expect }

/** テストごとに新しいブラウザ領域と配信サーバーを使うため、データは互いに混ざらない */
export const test = base.extend<{ app: AppPage }>({
  app: async ({ page }, provide) => {
    const site = await serveSite(CURRENT_BUILD)
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
    // 取引データを扱うアプリなので、自分の配信元以外へは一切通信しないことを全テストで確認する
    page.on('request', (request) => {
      if (!request.url().startsWith(site.url) && !/^(blob|data):/.test(request.url())) problems.push(`外部への通信: ${request.url()}`)
    })
    const app = new AppPage(page, site)
    await app.open('/')
    await provide(app)
    await site.close()
    expect(problems).toEqual([])
  },
})

export interface EntryValues {
  at?: string
  code?: string
  name?: string
  side?: '買建' | '売建'
  entry?: string
  stop?: string
  target?: string
  qty?: string
}

export class AppPage {
  readonly page: Page
  readonly site: StaticSite

  constructor(page: Page, site: StaticSite) {
    this.page = page
    this.site = site
  }

  async open(path: string) {
    await this.page.goto(`${this.site.url}#${path}`)
    await expect(this.page.getByRole('navigation')).toBeVisible()
  }

  tab(name: 'ホーム' | '新規入力' | '建玉' | '履歴' | '分析') {
    return this.page.getByRole('navigation').getByRole('link', { name })
  }

  field(name: string) {
    return this.page.getByRole('textbox', { name: new RegExp(`^${name}`) })
  }

  button(name: string | RegExp) {
    return this.page.getByRole('button', { name, exact: typeof name === 'string' })
  }

  get dialog() {
    return this.page.getByRole('dialog')
  }

  toast(text: string | RegExp) {
    return this.page.getByRole('status').getByText(text)
  }

  async fillEntry(values: EntryValues = {}) {
    const v = { at: '2026-12-01T09:05', code: '7203', side: '買建', entry: '2300', stop: '2280', target: '2340', qty: '100', ...values }
    await this.page.getByLabel('エントリー日時').fill(v.at)
    await this.field('銘柄コード').fill(v.code)
    if (v.name) await this.field('銘柄名').fill(v.name)
    await this.button(v.side).click()
    await this.field('エントリー価格').fill(v.entry)
    await this.field('損切り価格').fill(v.stop)
    await this.field('想定利確価格').fill(v.target)
    await this.field('株数').fill(v.qty)
  }

  async registerEntry(values: EntryValues = {}) {
    await this.tab('新規入力').click()
    await this.fillEntry(values)
    await this.button('取引を登録').click()
    await this.dialog.getByRole('button', { name: '登録する' }).click()
    await expect(this.toast(/登録しました/)).toBeVisible()
    await expect(this.dialog).toBeHidden()
  }

  async settle(values: { at?: string; price: string; qty?: string; cost?: string }) {
    await this.page.getByLabel('決済日時').fill(values.at ?? '2026-12-02T10:00')
    await this.field('決済価格').fill(values.price)
    if (values.qty) await this.field('決済株数').fill(values.qty)
    if (values.cost) await this.field('手数料等のコスト').fill(values.cost)
    await this.button('決済を登録').click()
    await this.dialog.getByRole('button', { name: '決済を登録する' }).click()
    await expect(this.dialog).toBeHidden()
  }

  /** 見出しと値の組から値を読む */
  stat(label: string) {
    return this.page.locator('.stat', { has: this.page.getByText(label, { exact: true }) }).locator('.stat-value')
  }
}
