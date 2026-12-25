import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { AppPage } from './fixtures.ts'
import { expect, test } from './fixtures.ts'
import { BROKEN_BUILD, LATER_BUILD, LATER_VERSION, NEXT_BUILD, NEXT_VERSION } from './setup.ts'

async function download(app: AppPage, start: () => Promise<void>) {
  await start()
  const waiting = app.page.waitForEvent('download')
  await app.dialog.getByRole('button', { name: 'ダウンロード' }).click()
  const file = await waiting
  return { name: file.suggestedFilename(), data: await readFile(await file.path()) }
}

const pickFile = async (page: Page, name: string, buffer: Buffer) =>
  page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer })

/** Service Worker がアプリ一式を保存し終えるまで待つ */
async function waitForOffline(app: AppPage) {
  await expect(async () => {
    await app.open('/settings')
    await app.page.reload()
    await expect(app.page.getByText('準備完了')).toBeVisible({ timeout: 1500 })
  }).toPass()
}

test('バックアップと復元：書き出したJSONから、統合と置き換えで元に戻せる', async ({ app, page }) => {
  await app.registerEntry({ code: '7203' })
  await app.registerEntry({ code: '6758' })
  await app.open('/settings')
  const backup = await download(app, () => app.button('バックアップを作成（JSON）').click())
  expect(backup.name).toMatch(/^信用取引バックアップ_\d{4}-\d{2}-\d{2}_\d{4}\.json$/)
  await expect(page.getByText('まだありません')).toBeHidden()

  // 1件削除し、1件追加した状態から統合する → 重複せず3件になる
  await app.tab('履歴').click()
  await page.getByRole('link', { name: /7203/ }).click()
  await app.button('この取引を削除').click()
  await app.dialog.getByRole('button', { name: '削除する' }).click()
  await app.registerEntry({ code: '9984' })
  await app.open('/settings/restore')
  await pickFile(page, backup.name, backup.data)
  await expect(page.getByText('破損や書き換えはありませんでした')).toBeVisible()
  await app.button('統合する').click()
  await app.dialog.getByRole('button', { name: '統合する' }).click()
  await expect(app.toast('統合しました（追加1件・更新0件）')).toBeVisible()
  await expect(page.getByText('3件・実現損益')).toBeVisible()

  // 置き換えると、バックアップ時点の2件だけになる
  await app.open('/settings/restore')
  await pickFile(page, backup.name, backup.data)
  await app.button('すべて置き換え').click()
  await app.button('置き換えて復元').click()
  await expect(app.dialog).toContainText('今ある取引3件を消し、ファイルの2件に置き換えます')
  await app.dialog.getByRole('button', { name: '置き換える' }).click()
  await expect(page.getByText('2件・実現損益')).toBeVisible()

  // 壊れたファイルは拒否し、データは変わらない
  await app.open('/settings/restore')
  await pickFile(page, 'broken.json', backup.data.subarray(0, backup.data.length - 200))
  await expect(page.getByText('復元できないファイルです')).toBeVisible()
  await app.tab('履歴').click()
  await expect(page.getByText('2件・実現損益')).toBeVisible()
})

test('Excel出力と取り込み：書き出したファイルを読み直し、エラー行は取り込まない', async ({ app, page }) => {
  await app.registerEntry({ code: '7203' })
  await app.open('/settings')
  const excel = await download(app, () => app.button('Excel（.xlsx）').click())
  expect(excel.name).toMatch(/\.xlsx$/)
  const files = unzipSync(excel.data)
  expect(strFromU8(files['xl/workbook.xml']!)).toContain('name="履歴"')
  const csv = await download(app, () => app.button('CSV（取引）').click())
  expect(csv.data.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
  expect(csv.data.toString('utf8')).toContain('トヨタ自動車')

  // 出力したファイルを、IDの無い別の取引2件（うち1件は損切り価格が数式エラー）に書き換えて取り込む
  const path = 'xl/worksheets/sheet1.xml'
  const sheet = strFromU8(files[path]!)
  const data = /<row r="2">.*?<\/row>/.exec(sheet)![0].replace(/<c r="A[N-P]2"[^>]*>.*?<\/c>/g, '')
  const second = data.replaceAll(/r="([A-Z]*)2"/g, 'r="$13"').replace('r="2"', 'r="3"').replace(/<c r="F3"[^>]*>.*?<\/c>/, '<c r="F3" t="e"><f>#REF!-20</f><v>#REF!</v></c>')
  files[path] = strToU8(sheet.replace(/<row r="2">.*?<\/row>/, data + second))
  // 売買区分の列が無い既存Excelに合わせる
  files['xl/sharedStrings.xml'] = strToU8(strFromU8(files['xl/sharedStrings.xml']!).replace('>売買区分<', '>独自の列<'))
  await app.open('/settings/import')
  await pickFile(page, '既存の記録.xlsx', Buffer.from(zipSync(files)))
  await expect(page.getByText(/数式エラーが1か所あります/)).toBeVisible()
  await expect(page.getByText('損切り価格: 数式エラー（#REF!）')).toBeVisible()

  // 読み取り方を変えたら、新しい条件での確認が終わるまで取り込めない（古い条件のまま保存しない）
  await expect(app.button('1件を取り込む')).toBeEnabled()
  await page.evaluate(() => {
    const original = SubtleCrypto.prototype.digest
    SubtleCrypto.prototype.digest = async function (...args) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return original.apply(this, args)
    }
  })
  await app.button('すべて売建').click()
  await expect(app.button('内容を確認しています…')).toBeDisabled()
  await app.button('1件を取り込む').click()
  await app.dialog.getByRole('button', { name: '取り込む' }).click()
  await expect(app.toast('1件の取引を取り込みました')).toBeVisible()
  await expect(page.getByText('2件・実現損益')).toBeVisible()
  await expect(page.getByRole('main').getByText('売建', { exact: true })).toHaveCount(1)
})

test('オフライン：通信なしで起動し、登録・決済・分析ができて、データが残る', async ({ app, page, context, browserName }) => {
  await waitForOffline(app)
  await context.setOffline(true)
  await app.site.close()
  // GitHub Pages のファイルは通常キャッシュにも10分残る。それが切れた後でも起動できることを確かめる
  if (browserName === 'chromium') await (await context.newCDPSession(page)).send('Network.clearBrowserCache')

  await page.goto(app.site.url)
  await expect(page.getByText('最初の取引を記録しましょう')).toBeVisible()
  await app.registerEntry()
  await app.tab('建玉').click()
  await page.getByRole('link', { name: /の決済を入力/ }).click()
  await app.settle({ price: '2330' })
  await page.reload()
  await app.tab('分析').click()
  await expect(app.stat('実現損益')).toHaveText('+3,000円')
})

test('アプリ更新：取引も入力途中の内容も残したまま、新しい版へ切り替わる', async ({ app, page }) => {
  await app.registerEntry()
  await waitForOffline(app)
  await expect(page.getByText(/^1\.0\.0/)).toBeVisible()

  app.site.publish(NEXT_BUILD)
  await app.button('更新を確認').click()
  await expect(page.getByText('新しい版を利用できます')).toBeVisible()
  await app.tab('新規入力').click()
  await app.field('銘柄コード').fill('9984')
  await app.field('エントリー価格').fill('9000')
  // 入力の直後に更新しても失われない
  await Promise.all([page.waitForEvent('load'), app.button('更新する').click()])

  await expect(app.field('エントリー価格')).toHaveValue('9000')
  await expect(app.field('銘柄コード')).toHaveValue('9984')
  await expect(page.getByText('新しい版を利用できます')).toBeHidden()
  await app.tab('履歴').click()
  await expect(page.getByText('1件・実現損益')).toBeVisible()
  await app.open('/settings')
  await expect(page.getByText(new RegExp(`^${NEXT_VERSION}`))).toBeVisible()
})

test('配信途中で壊れた新版は取り込まず、今の版を使い続ける', async ({ app, page }) => {
  await waitForOffline(app)
  const before = await page.evaluate(() => caches.keys())
  app.site.publish(BROKEN_BUILD)
  // 新版の準備が実際に始まり、内容の照合で中止されたことまで確かめる
  const result = await page.evaluate(async () => {
    const registration = (await navigator.serviceWorker.getRegistration())!
    await registration.update()
    const worker = registration.installing
    if (!worker) return '準備が始まっていない'
    return new Promise<string>((resolve) => {
      worker.addEventListener('statechange', () => resolve(worker.state))
    })
  })
  expect(result).toBe('redundant')
  expect(await page.evaluate(() => caches.keys())).toEqual(before)
  await app.site.close()
  await page.reload()
  await expect(page.getByRole('navigation')).toBeVisible()
})

test('更新が重なっても、後から届いた版がオフラインで起動できなくならない', async ({ app, page, context }) => {
  await waitForOffline(app)
  app.site.publish(NEXT_BUILD)
  await app.button('更新を確認').click()
  await expect(page.getByText('新しい版を利用できます')).toBeVisible()

  // さらに次の版のダウンロード中に、先の版へ切り替える
  app.site.publish(LATER_BUILD)
  const release = app.site.hold((file) => /^assets\/index-.*\.js$/.test(file))
  await app.button('更新を確認').click()
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.installing))).toBe(true)
  await Promise.all([page.waitForEvent('load'), app.button('更新する').click()])
  await expect(page.getByText(new RegExp(`^${NEXT_VERSION}`))).toBeVisible()

  release()
  await expect(page.getByText('新しい版を利用できます')).toBeVisible()
  await Promise.all([page.waitForEvent('load'), app.button('更新する').click()])
  await context.setOffline(true)
  await app.site.close()
  await page.goto(app.site.url)
  await app.open('/settings')
  await expect(page.getByText(new RegExp(`^${LATER_VERSION}`))).toBeVisible()
  // ブラウザの通常キャッシュで偶然表示できただけでなく、オフライン用の保存がそろっていることを確かめる
  await expect(page.getByText('準備完了')).toBeVisible()
  // 使い終わった版のキャッシュは残らない
  expect(await page.evaluate(() => caches.keys())).toHaveLength(1)
})

test('下書きを保存できない間は更新を中止し、入力内容を画面に残す', async ({ app, page }) => {
  await waitForOffline(app)
  app.site.publish(NEXT_BUILD)
  await app.button('更新を確認').click()
  await expect(page.getByText('新しい版を利用できます')).toBeVisible()
  await app.tab('新規入力').click()
  await page.evaluate(() => {
    const fail = () => {
      throw new DOMException('disk full', 'QuotaExceededError')
    }
    IDBObjectStore.prototype.put = fail
    Storage.prototype.setItem = fail
  })
  await app.field('エントリー価格').fill('9000')
  await expect(page.getByText('下書きを保存できていません')).toBeVisible()
  await app.button('更新する').click()
  await expect(page.getByText(/更新を中止しました/)).toBeVisible()
  await expect(app.field('エントリー価格')).toHaveValue('9000')
})
