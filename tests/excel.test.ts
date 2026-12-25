// @vitest-environment jsdom
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import type { Environment } from '../src/data/environment.ts'
import { loadPortfolio, updateExit } from '../src/data/repository.ts'
import { DEFAULT_SETTINGS, readSettings } from '../src/data/settings.ts'
import { listSnapshots, loadBundles } from '../src/io/backup.ts'
import { exitsCsv, historyCsv, parseCsv } from '../src/io/csv.ts'
import { buildWorkbook } from '../src/io/excelExport.ts'
import { cellText, findHeaderRow, findHistorySheet, matchHeaders, readChoiceSheet } from '../src/io/excelHeaders.ts'
import {
  choicesFromSheet, commitImport, diagnose, excursionFromHeader, guessExcursion, hasNegativeCost, initialMapping, planImport, readSpreadsheet, templateOf,
} from '../src/io/excelImport.ts'
import type { ImportOptions } from '../src/io/importRow.ts'
import type { TradeBundle } from '../src/domain/types.ts'
import type { SheetCell, SheetData } from '../src/io/xlsxReader.ts'
import { EMPTY_CELL, isDateFormat, readXlsx } from '../src/io/xlsxReader.ts'
import { openTestDatabase, view } from './helpers.ts'

const context = { holdingMode: 'business', environment: 'production' } as const

/** 既存Excelを模したブック。シート構成は仕様書の「スマホ入力・履歴・集計・選択肢」に合わせる */
function legacyWorkbook(): Uint8Array {
  const n = (ref: string, v: number, style = 0) => `<c r="${ref}" s="${style}"><v>${v}</v></c>`
  const t = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`
  const f = (ref: string, formula: string, v: string, type = '') => `<c r="${ref}"${type && ` t="${type}"`}><f>${formula}</f>${v === '' ? '' : `<v>${v}</v>`}</c>`
  const row = (r: number, ...cells: string[]) => `<row r="${r}">${cells.join('')}</row>`
  const sheet = (...rows: string[]) => `<worksheet xmlns="urn:main"><sheetData>${rows.join('')}</sheetData></worksheet>`
  const headers = ['No.', 'エントリー&#10;日時', '銘柄コード', '', 'エントリー価格', '損切り価格', '想定利確価格', '株数', '最大保有日数', 'エントリー理由', '確信度', '決済日時', '決済価格', '手数料等', 'MFE', 'MAE', '予想結果', 'ルール遵守', '振り返りメモ', '実現損益', '実現R', '独自メモ欄']
  const history = sheet(
    row(1, t('A1', '信用取引記録')),
    // 銘柄名の見出しは、ふりがな付きの共有文字列
    row(3, ...headers.map((h, i) => (i === 3 ? '<c r="D3" t="s"><v>0</v></c>' : t(`${String.fromCharCode(65 + i)}3`, h)))),
    // 4行目: 正常な買建（MAEはマイナスで記録）。損益の数式は売買を考慮せず正しい値
    row(4, n('A4', 1), n('B4', 46357.375, 1), n('C4', 7203), t('D4', 'トヨタ自動車'), n('E4', 2300), n('F4', 2280), n('G4', 2340), n('H4', 100), n('I4', 5), t('J4', '反発'), n('K4', 4), n('L4', 46358.625, 1), n('M4', 2330), n('N4', 200), n('O4', 4000), n('P4', -1000), t('Q4', '的中'), t('R4', '○'), t('S4', '良い'), f('T4', '(M4-E4)*H4-N4', '2800'), f('U4', 'T4/((E4-F4)*H4)', '1.4')),
    // 5行目: 売建。元の数式は買建前提なので損益の符号が逆になっている
    row(5, n('A5', 2), n('B5', 46360, 2), t('C5', '285A'), t('D5', 'キオクシア'), n('E5', 2300), n('F5', 2320), n('G5', 2250), n('H5', 100), n('L5', 46360, 2), n('M5', 2270), n('N5', 0), f('T5', '(M5-E5)*H5-N5', '-3000')),
    // 6行目: 建玉中
    row(6, n('A6', 3), t('B6', '2026/12/08 10:15'), n('C6', 9984), t('D6', 'ソフトバンクG'), n('E6', 9000), n('F6', 8980), n('H6', 100), f('T6', 'IF(M6="","",1)', '', 'str')),
    // 7行目: 損切り価格の参照が壊れている
    row(7, n('A7', 4), n('B7', 46362, 2), n('C7', 6758), t('D7', 'ソニー'), n('E7', 3000), f('F7', '#REF!*0.99', '#REF!', 'e'), n('H7', 100)),
    // 8行目: 一度も計算されていない数式
    row(8, n('A8', 5), n('B8', 46363, 2), n('C8', 6501), t('D8', '日立'), f('E8', 'B99*2', ''), n('F8', 3900), n('H8', 100)),
    // 9行目: 数値の代わりに文章
    row(9, n('A9', 6), t('B9', '12月初旬'), n('C9', 8306), t('D9', '三菱UFJ'), t('E9', '約1800'), n('F9', 1780), n('H9', 100)),
    // 10行目: 数式だけが入った空行
    row(10, f('A10', 'ROW()-3', '7'), f('T10', 'IF(M10="","",1)', '', 'str')),
  )
  const summary = sheet(row(1, t('A1', '勝率'), f('B1', 'COUNTIF(履歴!T:T,&quot;&gt;0&quot;)/0', '#DIV/0!', 'e')))
  const choices = sheet(
    row(1, t('A1', '予想結果'), t('B1', 'ルール遵守')),
    row(2, t('A2', '的中'), t('B2', '○')),
    row(3, t('A3', '外れ'), t('B3', '×')),
    row(4, t('B4', '微妙')),
  )
  const names = ['スマホ入力', '履歴', '集計', '選択肢']
  const files: Record<string, string> = {
    '_rels/.rels': '<Relationships xmlns="urn:rel"><Relationship Id="rId1" Type="urn:x/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': `<workbook xmlns="urn:main" xmlns:r="urn:r"><sheets>${names.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="urn:rel">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="urn:x/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="s" Type="urn:x/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="t" Type="urn:x/styles" Target="styles.xml"/></Relationships>`,
    'xl/sharedStrings.xml': '<sst xmlns="urn:main"><si><r><t>銘柄</t></r><r><t>名</t></r><rPh sb="0" eb="3"><t>メイガラメイ</t></rPh></si></sst>',
    'xl/styles.xml': '<styleSheet xmlns="urn:main"><numFmts><numFmt numFmtId="176" formatCode="yyyy/m/d\\ h:mm"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="176"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': sheet(row(1, t('A1', '銘柄コード'), n('B1', 7203), '<c r="C1" t="d"><v>2026-02-30T09:00:00</v></c>', '<c r="D1" t="d"><v>2026-02-28T09:00:00</v></c>')),
    'xl/worksheets/sheet2.xml': history,
    'xl/worksheets/sheet3.xml': summary,
    'xl/worksheets/sheet4.xml': choices,
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(xml)])))
}

const OPTIONS: ImportOptions = { missingSide: 'infer', excursion: 'amount', negativeCost: null }

const importContext = (existing: TradeBundle[] = [], environment: Environment = 'production') => ({ settings: DEFAULT_SETTINGS, environment, existing })

function openLegacy() {
  const sheets = readXlsx(legacyWorkbook())
  const sheet = sheets[findHistorySheet(sheets)]!
  const headerRow = findHeaderRow(sheet)!.row
  return { sheets, source: { fileName: '記録.xlsx', sheet, headerRow, mapping: initialMapping(sheet, headerRow) } }
}

describe('既存Excelの解析', () => {
  it('履歴シートと見出し行を見つけ、列を割り当てる（ふりがなは無視する）', () => {
    const { source } = openLegacy()
    expect(source.sheet.name).toBe('履歴')
    expect(source.headerRow).toBe(2)
    expect(source.mapping).toMatchObject({ entryAt: 1, code: 2, name: 3, entryPrice: 4, stopPrice: 5, qty: 7, exitAt: 11, cost: 13, mfe: 14, mae: 15, rule: 17, pnl: 19, realizedR: 20 })
    expect(source.mapping).not.toHaveProperty('side')
  })

  it('数式エラーと未計算の数式の場所を報告する', () => {
    const [, history, summary] = diagnose(openLegacy().sheets)
    expect(history).toMatchObject({ errors: [{ address: 'F7', formula: '#REF!*0.99', error: '#REF!' }], uncalculated: 1 })
    expect(summary?.errors).toEqual([{ address: 'B1', formula: 'COUNTIF(履歴!T:T,">0")/0', error: '#DIV/0!' }])
  })

  it('紛らわしい見出しを取り違えない', () => {
    expect(matchHeaders(['株数', '決済株数', 'MFE(R)', 'MFE', '損益率(%)', '実現損益（円）', '予定損失', '損切り価格(円)'])).toEqual([
      'qty', 'exitQty', 'mfeR', 'mfe', null, 'pnl', 'plannedLoss', 'stopPrice',
    ])
  })

  it('表示形式から日付のセルを見分ける', () => {
    expect(['yyyy/m/d h:mm', 'm"月"d"日"', '[$-411]ge.m.d', '[h]:mm'].map(isDateFormat)).toEqual([true, true, true, true])
    expect(['General', '#,##0"株"', '#,##0;[Red]-#,##0', '0.00E+00', '"day"0'].map(isDateFormat)).toEqual([false, false, false, false, false])
  })
})

describe('既存Excelの取り込み', () => {
  it('正しい行だけを取り込み対象にし、不正な行は理由を示す', async () => {
    const { source } = openLegacy()
    const rows = await planImport(source, OPTIONS, importContext())
    expect(rows.map((r) => [r.rowNumber, r.status])).toEqual([[4, 'ready'], [5, 'ready'], [6, 'ready'], [7, 'error'], [8, 'error'], [9, 'error']])
    expect(rows[3]!.errors).toEqual(['損切り価格: 数式エラー（#REF!）'])
    expect(rows[4]!.errors.join()).toContain('エントリー価格: 計算結果が保存されていない数式')
    expect(rows[5]!.errors.join()).toMatch(/エントリー日時: 日付として読めません（12月初旬）.*エントリー価格: 数値として読めません（約1800）/)
  })

  it('値・日時・符号を正しく読み取る', async () => {
    const { source } = openLegacy()
    const [toyota, kioxia, softbank] = await planImport(source, OPTIONS, importContext())
    expect(toyota!.bundle!.trade).toMatchObject({ entryAt: '2026-12-01T09:00:00+09:00', code: '7203', side: 'long', confidence: 4, importedFrom: '記録.xlsx / 履歴 / 4行目' })
    expect(toyota!.bundle!.exits[0]).toMatchObject({ exitAt: '2026-12-02T15:00:00+09:00', qty: 100, cost: 200, mfe: 4000, mae: 1000, ruleOk: true })
    expect(kioxia!.bundle!.trade).toMatchObject({ code: '285A', side: 'short' })
    expect(softbank!.bundle).toMatchObject({ trade: { entryAt: '2026-12-08T10:15:00+09:00' }, exits: [] })
  })

  it('元の数式の誤り（売建の符号違い）を照合で見つけ、誤った損益は取り込まない', async () => {
    const { source } = openLegacy()
    const [toyota, kioxia] = await planImport(source, OPTIONS, importContext())
    expect(toyota!.notes.join()).not.toContain('一致しません')
    expect(kioxia!.notes.join()).toContain('Excelの損益（-3,000円）と再計算（+3,000円）が一致しません')
  })

  it('MFE・MAEの種類は、見出しから分からなければ選ぶまで取り込めない', async () => {
    const { source } = openLegacy()
    expect(excursionFromHeader(source.sheet, source.headerRow, source.mapping)).toBeNull()
    const [row] = await planImport(source, { ...OPTIONS, excursion: null }, importContext())
    expect(row!.errors.join()).toContain('値の種類（株価／金額）を選んでください')
  })

  it('保存後に同じファイルを取り込み直しても重複せず、選択肢と列構成を引き継ぐ', async () => {
    const db = openTestDatabase()
    const { sheets, source } = openLegacy()
    const lists = readChoiceSheet(sheets)
    expect(lists).toEqual({ outcome: ['的中', '外れ'], rule: ['○', '×', '微妙'] })

    const rows = await planImport(source, OPTIONS, importContext())
    expect(await commitImport(db, 'test', rows, { choices: choicesFromSheet(DEFAULT_SETTINGS.choices, lists), excelTemplate: templateOf(source) })).toBe(3)
    const { trades, exits } = await loadPortfolio(db)
    expect([trades.length, exits.length]).toEqual([3, 2])
    expect(await listSnapshots(db)).toMatchObject([{ reason: 'Excel取り込みの前', trades: 0 }])
    expect((await readSettings(db)).choices.rule).toEqual([{ label: '○', ok: true }, { label: '×', ok: false }, { label: '微妙', ok: null }])

    const again = await planImport(source, OPTIONS, importContext(await loadBundles(db)))
    expect(again.map((r) => r.status)).toEqual(['duplicate', 'duplicate', 'duplicate', 'error', 'error', 'error'])
    db.close()
  })
})

const sample = [
  view({ code: '9984', name: '=危険な数式()', side: 'short', stopPrice: 2320, targetPrice: null, reason: '1行目\n2行目 <A&B> "引用"' }),
  view({ code: '7203', qty: 200, entryPrice: 2300.5, entryAt: '2026-11-30T09:05:00+09:00' }, [
    { qty: 100, price: 2330.5, cost: 100, mfe: 4000, mae: 500, memo: '一部利確' },
    { qty: 100, price: 2290.5, cost: 50, exitAt: '2026-12-03T10:00:00+09:00', memo: '残りを手仕舞い' },
  ]),
]

describe('Excel出力', () => {
  const sheets = readXlsx(buildWorkbook(sample, DEFAULT_SETTINGS, 'production'))
  const table = (name: string) => {
    const [header, ...rows] = sheets.find((s) => s.name === name)!.rows
    const titles = header!.map(cellText)
    return rows.map((r) => Object.fromEntries(titles.map((title, i) => [title, r[i]?.value ?? ''])))
  }

  it('既存と同じ名前のシートに決済明細を加えて出力し、数式は含まない', () => {
    expect(sheets.map((s) => s.name)).toEqual(['履歴', '決済明細', '集計', '選択肢'])
    expect(diagnose(sheets).every((d) => d.formulas === 0 && d.errors.length === 0)).toBe(true)
  })

  it('履歴は1取引1行で、部分決済は合算し、追加項目は右側に置く', () => {
    const rows = table('履歴')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      'No.': 1, 銘柄コード: '7203', エントリー価格: 2300.5, 株数: 200, 決済価格: 2310.5, 決済株数: 200, 手数料等: 150, 実現損益: 1850,
      'MFE(円)': 4000, 'MAE(円)': -500, 売買区分: '買建', 状態: '決済済み', 決済回数: 2, 取引ID: sample[1]!.trade.id,
      振り返りメモ: '【決済1】一部利確\n【決済2】残りを手仕舞い',
    })
    expect(rows[1]).toMatchObject({ 銘柄名: '=危険な数式()', 状態: '建玉中', 実現損益: '', エントリー理由: '1行目\n2行目 <A&B> "引用"' })
  })

  it('決済明細は1決済1行で、日時は日本時間のシリアル値になる', () => {
    const rows = table('決済明細')
    expect(rows.map((r) => [r['決済回'], r['実現損益']])).toEqual([[1, 2900], [2, -1050]])
    expect(sheets[1]!.rows[1]![0]).toMatchObject({ kind: 'date' })
    expect(rows[1]!['決済日時']).toBeCloseTo(46359 + 10 / 24, 8)
  })

  it('絵文字は残し、Excelで開けなくなる制御文字や壊れた文字だけを取り除く', () => {
    const [history] = readXlsx(buildWorkbook([view({ reason: '寄り\u0000付き\ud800🚀' })], DEFAULT_SETTINGS, 'production'))
    expect(history!.rows[1]!.map(cellText)).toContain('寄り付き🚀')
  })

  it('既存Excelを取り込んだ後は、その列順と見出しで出力する', () => {
    const { source } = openLegacy()
    const [, , headerRow] = source.sheet.rows
    const exported = readXlsx(buildWorkbook(sample, { ...DEFAULT_SETTINGS, excelTemplate: templateOf(source) }, 'production'))
    const [header, first] = exported[0]!.rows
    expect(header!.slice(0, headerRow!.length).map(cellText)).toEqual(headerRow!.map(cellText))
    expect(header!.slice(headerRow!.length).map(cellText)).toEqual(expect.arrayContaining(['売買区分', '想定値動き', '取引ID']))
    expect(first![19]).toMatchObject({ value: 1850 })
    expect(first![21]?.kind ?? 'empty').toBe('empty')
  })
})

describe('CSV出力', () => {
  it('Excelで文字化けせず、文章が数式として実行されない', () => {
    const csv = historyCsv(sample, context, null)
    expect(csv.startsWith('\ufeff')).toBe(true)
    const [header, first, second] = parseCsv(csv)
    const at = (row: string[] | undefined, title: string) => row?.[header!.indexOf(title)]
    expect(at(first, 'エントリー日時')).toBe('2026/11/30 09:05')
    expect(at(first, '実現損益')).toBe('1850')
    expect(at(second, '銘柄名')).toBe("'=危険な数式()")
    expect(at(second, 'エントリー理由')).toBe('1行目\n2行目 <A&B> "引用"')
    expect(parseCsv(exitsCsv(sample, context))).toHaveLength(3)
  })

  it('Shift_JISで保存されたCSVも読み込める', () => {
    const sjis = new Uint8Array([0x96, 0xc1, 0x95, 0xbf, 0x96, 0xbc, 0x0d, 0x0a, 0x37, 0x32, 0x30, 0x33])
    expect(readSpreadsheet('a.csv', sjis)[0]!.rows.map((r) => r.map(cellText))).toEqual([['銘柄名'], ['7203']])
  })
})

describe('アプリが出力したExcelの再取り込み', () => {
  const read = (sheet: SheetData) => ({ fileName: 'x.xlsx', sheet, headerRow: 0, mapping: initialMapping(sheet, 0) })
  const single = view({ code: '6758', entryAt: '2026-12-01T09:00:00+09:00' }, [{ price: 2330, mfe: 4000, mae: 500 }])

  it('既にある取引は重複とみなし、部分決済を含む行は取り込まない', async () => {
    const sheet = readXlsx(buildWorkbook(sample, DEFAULT_SETTINGS, 'production'))[0]!
    const source = read(sheet)
    expect(excursionFromHeader(sheet, 0, source.mapping)).toBe('amount')
    const rows = await planImport(source, OPTIONS, importContext([{ trade: sample[0]!.trade, exits: [] }]))
    expect(rows.map((r) => r.status)).toEqual(['error', 'duplicate'])
    expect(rows[0]!.errors.join()).toContain('JSONバックアップから復元')

    // 登録済みの取引なら、部分決済を含んでいてもエラーではなく登録済みとして扱う
    const all = sample.map((v) => ({ trade: v.trade, exits: v.exits.map((e) => e.exit) }))
    expect((await planImport(source, OPTIONS, importContext(all))).map((r) => [r.status, r.errors])).toEqual([['duplicate', []], ['duplicate', []]])
  })

  it('数値が文字列になるCSVでも、部分決済を1回の決済として取り込まない', async () => {
    const [sheet] = readSpreadsheet('x.csv', new TextEncoder().encode(historyCsv(sample, context, null)))
    const rows = await planImport(read(sheet!), OPTIONS, importContext())
    expect(rows.map((r) => r.status)).toEqual(['error', 'ready'])
    expect(rows[0]!.errors.join()).toContain('部分決済を含む取引')
  })

  it('決済明細を選んでも、分割決済の1回目だけが取り込まれることはない', async () => {
    const sheet = readXlsx(buildWorkbook(sample, DEFAULT_SETTINGS, 'production')).find((s) => s.name === '決済明細')!
    const rows = await planImport(read(sheet), OPTIONS, importContext())
    expect(rows.map((r) => r.status)).toEqual(['error', 'error'])
  })

  it.each([
    ['Excel', () => readXlsx(buildWorkbook([single], DEFAULT_SETTINGS, 'test'))[0]!],
    ['CSV', () => readSpreadsheet('x.csv', new TextEncoder().encode(historyCsv([single], { ...context, environment: 'test' }, null)))[0]!],
  ])('テストモードで書き出した%sは、本番データには取り込めない', async (_, create) => {
    const source = read(create())
    const [production] = await planImport(source, OPTIONS, importContext())
    expect(production).toMatchObject({ status: 'error', bundle: null })
    expect(production!.errors.join()).toContain('本番データには取り込めません')
    expect((await planImport(source, OPTIONS, importContext([], 'test')))[0]!.status).toBe('ready')
  })
})

describe('1つの建玉を2行に分けて決済したExcel', () => {
  const csv = (firstPrice: string) =>
    new TextEncoder().encode(
      [
        'エントリー日時,銘柄コード,銘柄名,エントリー価格,損切り価格,株数,決済日時,決済価格,手数料等,MFE,MAE,振り返りメモ',
        `2026/12/01,7203,トヨタ自動車,2300,2280,100,2026/12/02,${firstPrice},0,2350,2290,前半`,
        '2026/12/01,7203,トヨタ自動車,2300,2280,100,2026/12/04,2290,−100,2350,2285,後半',
      ].join('\r\n'),
    )
  const open = (firstPrice: string) => {
    const [sheet] = readSpreadsheet('分割.csv', csv(firstPrice))
    return { fileName: '分割.csv', sheet: sheet!, headerRow: 0, mapping: initialMapping(sheet!, 0) }
  }
  const options: ImportOptions = { missingSide: 'infer', excursion: 'price', negativeCost: 'expense' }

  it('前回エラーだった行を直して取り込み直しても、登録済みの取引と取り違えない', async () => {
    const db = openTestDatabase()
    const first = await planImport(open('約2330'), options, importContext())
    expect(first.map((r) => r.status)).toEqual(['error', 'ready'])
    await commitImport(db, 'test', first, {})

    // 取り込んだ後にアプリでメモを直していても、残りの内容から同じ取引だと分かる
    const [saved] = (await loadPortfolio(db)).exits
    await updateExit(db, saved!.id, { ...saved!, memo: '書き直したメモ' })

    const second = await planImport(open('2330'), options, importContext(await loadBundles(db)))
    expect(second.map((r) => r.status)).toEqual(['ready', 'duplicate'])
    expect(second[0]!.notes.join()).toContain('すでに登録されています')
    await commitImport(db, 'test', second, {})
    expect((await loadPortfolio(db)).exits.map((e) => e.price).sort()).toEqual([2290, 2330])

    const third = await planImport(open('2330'), options, importContext(await loadBundles(db)))
    expect(third.map((r) => r.status)).toEqual(['duplicate', 'duplicate'])
    db.close()
  })

  it('CSVの文字列でも、全角マイナスのコストとMFEの種類を見分ける', () => {
    expect(hasNegativeCost(open('2330'))).toBe(true)
    expect(guessExcursion(open('2330'))).toBe('price')
  })
})

describe('日付と時刻のセル', () => {
  const cell = (kind: SheetCell['kind'], value: string | number): SheetCell => ({ kind, value, formula: null })
  const planWithTime = async (time: SheetCell) => {
    const headers = ['エントリー日', 'エントリー時刻', '銘柄コード', 'エントリー価格', '損切り価格', '株数'].map((h) => cell('text', h))
    const row = [cell('date', 46357), time, ...[7203, 2300, 2280, 100].map((n) => cell('number', n))]
    const sheet = { name: '履歴', rows: [headers, row] }
    return (await planImport({ fileName: 'x', sheet, headerRow: 0, mapping: initialMapping(sheet, 0) }, OPTIONS, importContext()))[0]!
  }

  it('時刻が別の列にあれば組み合わせる', async () => {
    expect((await planWithTime(cell('number', 0.375))).bundle?.trade.entryAt).toBe('2026-12-01T09:00:00+09:00')
    expect((await planWithTime(EMPTY_CELL)).bundle?.trade.entryAt).toBe('2026-12-01T00:00:00+09:00')
  })

  it.each([
    ['TRUE', cell('boolean', 1)],
    ['負の数', cell('number', -0.5)],
    ['25:00', cell('text', '25:00')],
  ])('時刻の列の「%s」を、もっともらしい時刻に読み替えない', async (_, time) => {
    const row = await planWithTime(time)
    expect(row.status).toBe('error')
    expect(row.errors.join()).toContain('時刻として読めません')
  })

  it('存在しない日付を翌月へ繰り越さない', () => {
    const [input] = readXlsx(legacyWorkbook())
    expect(input!.rows[0]!.slice(2).map((c) => c.kind)).toEqual(['text', 'date'])
  })
})
