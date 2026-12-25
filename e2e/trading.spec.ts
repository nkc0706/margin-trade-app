import { expect, test } from './fixtures.ts'

test('新規登録：確認後に保存し、入力欄をクリアして建玉と履歴に追加する', async ({ app, page }) => {
  await app.tab('新規入力').click()
  await app.fillEntry()
  // 銘柄名はコードから補完される
  await expect(app.field('銘柄名')).toHaveValue('トヨタ自動車')
  await expect(page.getByText('上限まで残り 300円')).toBeVisible()
  await app.button('取引を登録').click()
  await expect(app.dialog).toContainText('予定RR2.00')
  await expect(app.dialog).toContainText('未入力の項目があります')
  await app.dialog.getByRole('button', { name: '登録する' }).click()

  await expect(app.toast('登録しました：7203 トヨタ自動車')).toBeVisible()
  await expect(app.field('銘柄コード')).toHaveValue('')
  await expect(app.field('エントリー価格')).toHaveValue('')
  await app.tab('建玉').click()
  await expect(page.getByRole('link', { name: '7203 トヨタ自動車 の決済を入力' })).toContainText('100株')
  await app.tab('履歴').click()
  await expect(page.getByRole('link', { name: /7203 トヨタ自動車/ })).toContainText('建玉中')
})

test('連続登録と二重タップ：続けて登録でき、素早く2回押しても1件だけ保存する', async ({ app, page }) => {
  await app.registerEntry({ code: '7203' })
  await app.registerEntry({ code: '285A', name: 'キオクシア', side: '売建', stop: '2320', target: '2250' })
  await app.fillEntry({ code: '9984' })
  await app.button('取引を登録').click()
  // 画面の再描画を待たず、同じ瞬間に2回押す
  await app.dialog.getByRole('button', { name: '登録する' }).evaluate((button: HTMLButtonElement) => {
    button.click()
    button.click()
  })
  await expect(app.dialog).toBeHidden()
  await app.tab('履歴').click()
  await expect(page.getByText('3件・実現損益')).toBeVisible()
  await expect(page.getByRole('main').getByRole('link')).toHaveCount(3)
})

test('必須項目の検証：足りない項目を示し、保存しない', async ({ app, page }) => {
  await app.tab('新規入力').click()
  await app.button('取引を登録').click()
  await expect(page.getByText('入力を直す必要がある項目が6件あります')).toBeVisible()
  await expect(app.field('銘柄コード')).toHaveAttribute('aria-invalid', 'true')
  await expect(app.dialog).toBeHidden()
})

test('下書き復元：入力途中で閉じても、開き直すと続きから入力できる', async ({ app, page }) => {
  await app.tab('新規入力').click()
  await app.field('銘柄コード').fill('8306')
  await app.button('売建').click()
  await page.getByText('エントリー理由').click()
  await page.getByRole('textbox', { name: 'エントリー理由' }).fill('戻り売り')
  // 保存の待ち時間を与えずに読み込み直す
  await page.reload()
  await expect(page.getByText('入力の途中だった内容を復元しました')).toBeVisible()
  await expect(app.field('銘柄コード')).toHaveValue('8306')
  await expect(app.button('売建')).toHaveAttribute('aria-pressed', 'true')

  await app.tab('ホーム').click()
  await expect(page.getByText('入力途中の取引があります')).toBeVisible()
  await page.getByRole('link', { name: '続きを入力' }).click()
  await app.button('破棄してやり直す').click()
  await expect(app.field('銘柄コード')).toHaveValue('')
  await page.reload()
  await expect(app.field('銘柄コード')).toHaveValue('')
})

test('登録失敗：入力内容を残し、理由を表示して、もう一度登録できる', async ({ app, page }) => {
  await app.tab('新規入力').click()
  await app.fillEntry()
  await app.button('取引を登録').click()
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function () {
      IDBObjectStore.prototype.add = original
      throw new DOMException('disk full', 'QuotaExceededError')
    }
  })
  await app.dialog.getByRole('button', { name: '登録する' }).click()
  await expect(app.dialog.getByText('保存できませんでした')).toBeVisible()
  await expect(app.dialog.getByText('空き容量が足りない')).toBeVisible()
  await app.dialog.getByRole('button', { name: '戻る' }).click()
  await expect(app.field('エントリー価格')).toHaveValue('2300')

  await app.button('取引を登録').click()
  await app.dialog.getByRole('button', { name: '登録する' }).click()
  await expect(app.toast(/登録しました/)).toBeVisible()
  await app.tab('履歴').click()
  await expect(page.getByText('1件・実現損益')).toBeVisible()
})

test('ゼロ除算と上限超過：警告しつつ登録でき、超過の理由を記録する', async ({ app, page }) => {
  await app.tab('新規入力').click()
  await app.fillEntry({ stop: '2300' })
  await expect(page.getByText(/損切り価格がエントリー価格と同じです/)).toBeVisible()

  await app.field('損切り価格').fill('2270')
  await expect(page.getByText('予定損失 3,000円 が上限 2,300円 を超えています。')).toBeVisible()
  await page.getByLabel('上限超過の理由').fill('決算前の値幅を考慮')
  await app.button('取引を登録').click()
  await app.dialog.getByRole('button', { name: '登録する' }).click()
  await app.tab('履歴').click()
  await page.getByRole('link', { name: /7203/ }).click()
  await expect(page.getByText('決算前の値幅を考慮')).toBeVisible()
  await expect(page.getByText('（上限 2,300円 超過）')).toBeVisible()
})

test('買建の部分決済と全決済：残りがゼロになったときだけ決済済みになる', async ({ app, page }) => {
  await app.registerEntry({ qty: '300' })
  await app.tab('建玉').click()
  await page.getByRole('link', { name: /の決済を入力/ }).click()
  await expect(app.field('決済株数')).toHaveValue('300')

  await app.field('決済株数').fill('400')
  await app.field('決済価格').fill('2330')
  await app.button('決済を登録').click()
  await expect(page.getByText('未決済は300株です')).toBeVisible()

  await app.settle({ price: '2330', qty: '100', cost: '250' })
  await expect(app.toast('決済を登録しました（残り200株）')).toBeVisible()
  await expect(page.getByText('部分決済1回・確定済み')).toContainText('+2,750円')

  await page.getByRole('link', { name: /の決済を入力/ }).click()
  await expect(app.field('決済株数')).toHaveValue('200')
  await app.settle({ price: '2290', at: '2026-12-03T10:00' })
  await expect(app.toast('7203 をすべて決済しました')).toBeVisible()
  await expect(page.getByText('建玉はありません')).toBeVisible()

  await app.tab('分析').click()
  // +2,750 - 2,000 = +750円。決済は2回でも取引は1件
  await expect(app.stat('決済済み取引')).toHaveText('1件')
  await expect(app.stat('勝率')).toHaveText('100.0%')
  await expect(app.stat('実現損益')).toHaveText('+750円')
})

test('売建の決済：損益・R・MFE/MAEの符号が正しい', async ({ app, page }) => {
  await app.registerEntry({ code: '6758', side: '売建', stop: '2320', target: '2250' })
  await app.tab('建玉').click()
  await page.getByRole('link', { name: /の決済を入力/ }).click()
  await page.getByLabel('決済日時').fill('2026-12-02T10:00')
  await app.field('決済価格').fill('2270')
  await app.button('金額で入力').click()
  await app.field('MFE').fill('4000')
  await app.field('MAE').fill('-1000')
  await app.button('違反').click()
  await expect(app.stat('実現損益')).toHaveText('+3,000円')
  await expect(app.stat('実現R')).toHaveText('+1.50R')
  await expect(page.getByText('+4,000円・+2.00R')).toBeVisible()
  await expect(page.getByText('-1,000円・-0.50R')).toBeVisible()
  await app.settle({ price: '2270' })
  await app.tab('分析').click()
  await expect(app.stat('ルール遵守率')).toHaveText('0.0%')
})

test('履歴の修正と削除：修正日時を残し、ゴミ箱から元に戻せる', async ({ app, page }) => {
  await app.registerEntry()
  await app.tab('履歴').click()
  await page.getByRole('link', { name: /7203/ }).click()
  await expect(page.getByText('修正なし')).toBeVisible()

  await page.getByRole('link', { name: '取引内容を修正' }).click()
  await app.field('エントリー価格').fill('2305')
  await app.button('修正内容を確認').click()
  await app.dialog.getByRole('button', { name: '修正を保存する' }).click()
  await expect(app.toast('取引を修正しました')).toBeVisible()
  await expect(page.getByText('修正なし')).toBeHidden()
  await page.getByText('修正履歴（1件）').click()
  await expect(page.getByText('エントリー価格：2,300円 → 2,305円')).toBeVisible()
  // 保存が済んだ修正の下書きは残らない
  await page.getByRole('link', { name: '取引内容を修正' }).click()
  await expect(app.field('エントリー価格')).toHaveValue('2305')
  await expect(page.getByText('修正の途中だった内容を復元しました')).toBeHidden()
  await app.button('戻る').click()

  await app.button('この取引を削除').click()
  await expect(app.dialog).toContainText('この取引を削除しますか？')
  await app.dialog.getByRole('button', { name: '戻る' }).click()
  await app.button('この取引を削除').click()
  await app.dialog.getByRole('button', { name: '削除する' }).click()
  await expect(page.getByText('取引履歴はまだありません')).toBeVisible()

  await page.getByRole('link', { name: 'ゴミ箱を開く' }).click()
  await page.getByRole('button', { name: /7203 トヨタ自動車/ }).click()
  await app.dialog.getByRole('button', { name: '元に戻す' }).click()
  await app.tab('履歴').click()
  await expect(page.getByRole('link', { name: /7203/ })).toBeVisible()
})

test('履歴の検索：銘柄・日付・売買・状態で絞り込める', async ({ app, page }) => {
  await app.registerEntry({ code: '7203', at: '2026-11-02T09:00' })
  await app.registerEntry({ code: '6758', at: '2026-12-01T09:00', side: '売建', stop: '2320', target: '2250' })
  await app.registerEntry({ code: '9984', at: '2026-12-10T09:00' })
  await app.tab('履歴').click()
  const rows = page.getByRole('main').getByRole('listitem')
  await page.getByRole('searchbox').fill('ソニー')
  await expect(rows).toHaveCount(1)
  await page.getByRole('searchbox').fill('')
  await app.button('日付・売買・状態で絞り込む').click()
  await page.getByLabel('開始日').fill('2026-12-01')
  await expect(rows).toHaveCount(2)
  await app.button('買建').click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('9984')
  await app.button('決済済み').click()
  await expect(page.getByText('条件に合う取引がありません')).toBeVisible()
  await page.getByRole('main').getByRole('button', { name: '条件をクリア' }).first().click()
  await expect(rows).toHaveCount(3)
})

test('テストモード：本番データと完全に分かれている', async ({ app, page }) => {
  await app.registerEntry()
  await app.open('/settings')
  await page.getByText('テストモード', { exact: true }).click()
  await app.button('テストモードに切り替える').click()
  await expect(page.getByText('テストモード（本番データには影響しません）')).toBeVisible()
  await expect(page.getByText('最初の取引を記録しましょう')).toBeVisible()
  await app.open('/settings')
  await app.button('サンプルを追加').click()
  await expect(app.toast('サンプル取引を追加しました')).toBeVisible()
  await app.button('本番データに戻る').click()
  await expect(page.getByText('テストモード（本番データには影響しません）')).toBeHidden()
  await app.tab('履歴').click()
  await expect(page.getByText('1件・実現損益')).toBeVisible()
})

test.describe('端末の時計が海外の時間帯でも', () => {
  test.use({ timezoneId: 'America/New_York' })
  test('日時の初期値は日本時間になる', async ({ app, page }) => {
    await page.clock.setFixedTime(new Date('2026-12-24T16:30:00Z'))
    await app.tab('新規入力').click()
    await expect(page.getByLabel('エントリー日時')).toHaveValue('2026-12-25T01:30')
  })
})
