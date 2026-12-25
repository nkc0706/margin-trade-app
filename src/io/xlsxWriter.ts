import { strToU8, zipSync } from 'fflate'
import { D } from '../domain/numbers.ts'

/*
 * .xlsx の書き出し。値だけを書き込み、数式は出力しない
 * （計算はアプリ側で済ませ、誤った数式がExcelへ混入しないようにするため）。
 */

export type CellFormat = 'text' | 'wrap' | 'title' | 'count' | 'price' | 'money' | 'ratio' | 'rate' | 'datetime' | 'date' | 'time'

export interface Cell {
  value: string | number | null
  format: CellFormat
}

export interface Column {
  header: string
  width: number
  /** 既存Excelには無い、アプリ独自の追加列（見出しの色を変えて区別する） */
  extra?: boolean
}

export interface TableSheet {
  name: string
  columns: Column[]
  rows: Cell[][]
  /** 左側に固定する列数 */
  frozenColumns?: number
}

/** 見出し行を持たない自由配置のシート */
export interface FreeSheet {
  name: string
  widths: number[]
  rows: (Cell | HeaderCell)[][]
}

export interface HeaderCell {
  header: string
}

type AnyCell = Cell | HeaderCell | ExtraHeaderCell
interface ExtraHeaderCell {
  extraHeader: string
}

const RED_NEGATIVE = (positive: string) => `${positive};[Red]-${positive}`

/** 小数の有無で書式を変える。「#,##0.##」だと整数が「1,234.」と表示されてしまうため */
const PRICE_FORMATS = ['#,##0', '#,##0.0', '#,##0.00', '#,##0.000', '#,##0.0000']

const NUMBER_FORMATS = {
  text: 'General',
  wrap: 'General',
  title: 'General',
  header: 'General',
  extraHeader: 'General',
  count: '#,##0',
  price0: PRICE_FORMATS[0]!,
  price1: PRICE_FORMATS[1]!,
  price2: PRICE_FORMATS[2]!,
  price3: PRICE_FORMATS[3]!,
  price4: PRICE_FORMATS[4]!,
  money: RED_NEGATIVE('#,##0'),
  ratio: RED_NEGATIVE('0.00'),
  rate: '0.0%',
  datetime: 'yyyy/mm/dd hh:mm',
  date: 'yyyy/mm/dd',
  time: 'hh:mm',
} as const

type StyleName = keyof typeof NUMBER_FORMATS

const STYLE_NAMES = Object.keys(NUMBER_FORMATS) as StyleName[]
const styleIndex = (name: StyleName) => STYLE_NAMES.indexOf(name) + 1

/** XML 1.0 で使える文字だけを残す（制御文字や壊れたサロゲートがあるとExcelで開けなくなる） */
const escapeXml = (text: string): string =>
  text
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

/** 0始まりの列番号を A, B, …, AA へ */
export function columnName(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

function stylesXml(): string {
  const formats = STYLE_NAMES.map((name) => NUMBER_FORMATS[name])
  const custom = [...new Set(formats)].filter((f) => f !== 'General')
  const idOf = (format: string) => (format === 'General' ? 0 : 164 + custom.indexOf(format))
  const numFmts = custom.map((f) => `<numFmt numFmtId="${idOf(f)}" formatCode="${escapeXml(f)}"/>`).join('')
  const xfs = STYLE_NAMES.map((name) => {
    const [font, fill] = name === 'header' ? [1, 2] : name === 'extraHeader' ? [2, 3] : name === 'title' ? [3, 0] : [0, 0]
    const isHeader = name === 'header' || name === 'extraHeader'
    const alignment = isHeader
      ? '<alignment horizontal="center" vertical="center" wrapText="1"/>'
      : `<alignment vertical="top"${name === 'wrap' ? ' wrapText="1"' : ''}/>`
    return `<xf numFmtId="${idOf(NUMBER_FORMATS[name])}" fontId="${font}" fillId="${fill}" borderId="${isHeader ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${alignment}</xf>`
  }).join('')
  const font = (extra: string, color: string) =>
    `<font>${extra}<sz val="11"/><color rgb="${color}"/><name val="游ゴシック"/><family val="3"/><charset val="128"/></font>`
  const fill = (color: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${color}"/><bgColor indexed="64"/></patternFill></fill>`
  const edge = (side: string) => `<${side} style="thin"><color rgb="FFB8C7D9"/></${side}>`
  return `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="${custom.length}">${numFmts}</numFmts><fonts count="4">${font('', 'FF1A2433')}${font('<b/>', 'FFFFFFFF')}${font('<b/>', 'FF12305A')}${font('<b/>', 'FF12305A')}</fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill('FF12305A')}${fill('FFDCEBF9')}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${edge('left')}${edge('right')}${edge('top')}${edge('bottom')}<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${STYLE_NAMES.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${xfs}</cellXfs><cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
}

class SharedStrings {
  private readonly indexes = new Map<string, number>()
  private total = 0

  add(text: string): number {
    this.total++
    const existing = this.indexes.get(text)
    if (existing !== undefined) return existing
    const index = this.indexes.size
    this.indexes.set(text, index)
    return index
  }

  toXml(): string {
    const items = [...this.indexes.keys()].map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`).join('')
    return `${XML}<sst xmlns="${MAIN}" count="${this.total}" uniqueCount="${this.indexes.size}">${items}</sst>`
  }
}

/** Excelの1セルに入る上限 */
const CELL_TEXT_LIMIT = 32_767

function cellStyle(cell: AnyCell): StyleName {
  if ('header' in cell) return 'header'
  if ('extraHeader' in cell) return 'extraHeader'
  if (cell.format !== 'price') return cell.format
  const text = typeof cell.value === 'number' ? D(cell.value).toFixed() : ''
  const decimals = text.includes('.') ? text.length - text.indexOf('.') - 1 : 0
  return `price${Math.min(decimals, 4)}` as StyleName
}

function cellXml(reference: string, cell: AnyCell, strings: SharedStrings): string {
  const value = 'header' in cell ? cell.header : 'extraHeader' in cell ? cell.extraHeader : cell.value
  if (value === null || value === '') return ''
  const style = styleIndex(cellStyle(cell))
  if (typeof value === 'number') return `<c r="${reference}" s="${style}"><v>${value}</v></c>`
  return `<c r="${reference}" s="${style}" t="s"><v>${strings.add(value.slice(0, CELL_TEXT_LIMIT))}</v></c>`
}

function sheetXml(sheet: TableSheet | FreeSheet, strings: SharedStrings, selected: boolean): string {
  const table = 'columns' in sheet
  const widths = table ? sheet.columns.map((c) => c.width) : sheet.widths
  const rows: AnyCell[][] = table
    ? [sheet.columns.map((c): AnyCell => (c.extra ? { extraHeader: c.header } : { header: c.header })), ...sheet.rows]
    : sheet.rows
  const lastColumn = columnName(Math.max(0, widths.length - 1))
  const frozen = table ? (sheet.frozenColumns ?? 0) : 0
  const pane = table
    ? `<pane${frozen ? ` xSplit="${frozen}"` : ''} ySplit="1" topLeftCell="${columnName(frozen)}2" activePane="${frozen ? 'bottomRight' : 'bottomLeft'}" state="frozen"/>`
    : ''
  const body = rows
    .map((row, r) => {
      const cells = row.map((cell, c) => cellXml(`${columnName(c)}${r + 1}`, cell, strings)).join('')
      return `<row r="${r + 1}"${table && r === 0 ? ' ht="33" customHeight="1"' : ''}>${cells}</row>`
    })
    .join('')
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')
  const filter = table && sheet.rows.length > 0 ? `<autoFilter ref="A1:${lastColumn}${rows.length}"/>` : ''
  return `${XML}<worksheet xmlns="${MAIN}"><dimension ref="A1:${lastColumn}${Math.max(1, rows.length)}"/><sheetViews><sheetView${selected ? ' tabSelected="1"' : ''} workbookViewId="0"${table ? '' : ' showGridLines="0"'}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18.75"/><cols>${cols}</cols><sheetData>${body}</sheetData>${filter}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/></worksheet>`
}

export function writeXlsx(sheets: (TableSheet | FreeSheet)[]): Uint8Array<ArrayBuffer> {
  const strings = new SharedStrings()
  const sheetFiles = sheets.map((sheet, i) => sheetXml(sheet, strings, i === 0))
  const override = (part: string, type: string) =>
    `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`
  const relation = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${RELATIONSHIPS}/${type}" Target="${target}"/>`

  const files: Record<string, string> = {
    '[Content_Types].xml': `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${override('/xl/workbook.xml', 'sheet.main')}${sheets.map((_, i) => override(`/xl/worksheets/sheet${i + 1}.xml`, 'worksheet')).join('')}${override('/xl/styles.xml', 'styles')}${override('/xl/sharedStrings.xml', 'sharedStrings')}</Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="${PACKAGE}/relationships">${relation('rId1', 'officeDocument', 'xl/workbook.xml')}</Relationships>`,
    'xl/workbook.xml': `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15000"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => relation(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('')}${relation(`rId${sheets.length + 1}`, 'styles', 'styles.xml')}${relation(`rId${sheets.length + 2}`, 'sharedStrings', 'sharedStrings.xml')}</Relationships>`,
    'xl/styles.xml': stylesXml(),
    'xl/sharedStrings.xml': strings.toXml(),
  }
  sheetFiles.forEach((xml, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = xml
  })
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(xml)])), { level: 6 })
}
