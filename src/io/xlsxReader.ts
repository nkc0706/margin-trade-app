import { strFromU8, unzipSync } from 'fflate'
import { AppError } from '../data/errors.ts'
import { inputToJst } from '../domain/dates.ts'
import { toSerial } from './excelSerial.ts'

/*
 * .xlsx / .xlsm の読み込み。値だけでなく、数式の有無と数式エラーを区別して返す。
 * 罫線や図形など取り込みに不要な部分は読まないため、凝ったブックでも失敗しにくい。
 */

export type CellKind = 'empty' | 'text' | 'number' | 'date' | 'boolean' | 'error' | 'uncalculated'

export interface SheetCell {
  kind: CellKind
  /** text/error は文字列、number/date は数値（dateは1900年基準のシリアル値）、boolean は 0/1 */
  value: string | number
  /** 数式セルなら式（先頭の = は含まない）。共有数式の2つ目以降など式の本文が無い場合は空文字 */
  formula: string | null
}

export interface SheetData {
  name: string
  /** rows[行番号-1][列番号] */
  rows: SheetCell[][]
}

export const EMPTY_CELL: SheetCell = { kind: 'empty', value: '', formula: null }

const MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024
const MAX_ROWS = 100_000

const unreadable = (detail: string) => new AppError(`Excelファイルを読み込めません。${detail}`)

function parseXml(files: Record<string, Uint8Array>, path: string): Document | null {
  const file = files[path]
  if (!file) return null
  const document = new DOMParser().parseFromString(strFromU8(file), 'application/xml')
  if (document.getElementsByTagName('parsererror').length > 0) throw unreadable(`内部データ（${path}）が壊れています。`)
  return document
}

/** 名前空間の接頭辞（<x:c> など）が付いたファイルにも対応する */
const elements = (parent: Document | Element, name: string): Element[] => [...parent.getElementsByTagNameNS('*', name)]

const childElements = (parent: Element, name: string): Element[] => [...parent.children].filter((e) => e.localName === name)

/** ふりがな（rPh）を除いた文字列。日本語のExcelでは rPh が混ざるため、単純に連結すると読みが付いてしまう */
function richText(item: Element): string {
  const parts = [...childElements(item, 't'), ...childElements(item, 'r').flatMap((run) => childElements(run, 't'))]
  return decodeEscapes(parts.map((t) => t.textContent ?? '').join(''))
}

const decodeEscapes = (text: string) =>
  text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).replace(/\r\n?/g, '\n')

/** 日付・時刻を表す組み込みの表示形式（27〜36・50〜58は日本語環境の和暦など） */
const isBuiltInDate = (id: number) =>
  (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)

export function isDateFormat(code: string): boolean {
  const pattern = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/[_*]./g, '')
    .replace(/\[(?!(h+|m+|s+)\])[^\]]*\]/gi, '')
  return !/general/i.test(pattern) && /[ymdhs]/i.test(pattern)
}

function dateStyles(styles: Document | null): boolean[] {
  if (!styles) return []
  const custom = new Map(
    elements(styles, 'numFmt').map((f) => [Number(f.getAttribute('numFmtId')), isDateFormat(f.getAttribute('formatCode') ?? '')]),
  )
  const cellXfs = elements(styles, 'cellXfs')[0]
  if (!cellXfs) return []
  return childElements(cellXfs, 'xf').map((xf) => {
    const id = Number(xf.getAttribute('numFmtId') ?? 0)
    return custom.get(id) ?? isBuiltInDate(id)
  })
}

const ISO_DATE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?Z?)?$/

/** 2月30日のような存在しない日付は、翌月へ繰り越さずに null を返す */
function isoToSerial(text: string): number | null {
  const match = ISO_DATE.exec(text)
  const value = match && inputToJst(`${match[1]}T${match[2] ?? '00:00'}`)
  return value ? toSerial(value) : null
}

interface Context {
  strings: string[]
  dates: boolean[]
  /** 1904年基準のブックを1900年基準へ直すための加算日数 */
  dateOffset: number
}

function readCell(cell: Element, context: Context): SheetCell {
  const formulaElement = childElements(cell, 'f')[0]
  const formula = formulaElement ? (formulaElement.textContent ?? '') : null
  const type = cell.getAttribute('t') ?? 'n'
  const raw = childElements(cell, 'v')[0]?.textContent ?? null

  if (type === 'inlineStr') {
    const inline = childElements(cell, 'is')[0]
    const text = inline ? richText(inline) : ''
    return text === '' ? { ...EMPTY_CELL, formula } : { kind: 'text', value: text, formula }
  }
  if (raw === null || raw === '') {
    // 数式の結果が空文字なら t="str"。それ以外で値が無いのは、Excelで一度も計算されていないブック
    if (formula !== null && type !== 'str') return { kind: 'uncalculated', value: '', formula }
    return { ...EMPTY_CELL, formula }
  }
  if (type === 'e') return { kind: 'error', value: raw, formula }
  if (type === 'b') return { kind: 'boolean', value: raw === '1' || raw === 'true' ? 1 : 0, formula }
  if (type === 's') return textCell(context.strings[Number(raw)] ?? '', formula)
  if (type === 'str') return textCell(decodeEscapes(raw), formula)
  if (type === 'd') {
    const serial = isoToSerial(raw)
    return serial === null ? textCell(raw, formula) : { kind: 'date', value: serial, formula }
  }
  const value = Number(raw)
  if (!Number.isFinite(value)) return textCell(raw, formula)
  const isDate = context.dates[Number(cell.getAttribute('s') ?? 0)] ?? false
  return isDate ? { kind: 'date', value: value + context.dateOffset, formula } : { kind: 'number', value, formula }
}

const textCell = (text: string, formula: string | null): SheetCell =>
  text === '' ? { ...EMPTY_CELL, formula } : { kind: 'text', value: text, formula }

export function columnIndex(reference: string): number {
  let index = 0
  for (const char of /^[A-Z]+/.exec(reference)?.[0] ?? '') index = index * 26 + char.charCodeAt(0) - 64
  return index - 1
}

function readSheet(document: Document, context: Context): SheetCell[][] {
  const rows: SheetCell[][] = []
  let nextRow = 0
  for (const row of elements(document, 'row')) {
    const rowIndex = row.hasAttribute('r') ? Number(row.getAttribute('r')) - 1 : nextRow
    nextRow = rowIndex + 1
    const cells: SheetCell[] = []
    let nextColumn = 0
    for (const cell of childElements(row, 'c')) {
      const reference = cell.getAttribute('r')
      const column = reference ? columnIndex(reference) : nextColumn
      nextColumn = column + 1
      const value = readCell(cell, context)
      if (value.kind === 'empty' && value.formula === null) continue
      while (cells.length < column) cells.push(EMPTY_CELL)
      cells[column] = value
    }
    if (cells.length === 0) continue
    if (rowIndex >= MAX_ROWS) throw unreadable(`行数が多すぎます（上限${MAX_ROWS.toLocaleString()}行）。`)
    while (rows.length < rowIndex) rows.push([])
    rows[rowIndex] = cells
  }
  return rows
}

/** ブック内の相対パスを正規化する */
function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const part of target.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.') parts.push(part)
  }
  return parts.join('/')
}

function relationships(files: Record<string, Uint8Array>, part: string): { id: string; type: string; target: string }[] {
  const slash = part.lastIndexOf('/')
  const document = parseXml(files, `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`)
  if (!document) return []
  return elements(document, 'Relationship').map((r) => ({
    id: r.getAttribute('Id') ?? '',
    type: (r.getAttribute('Type') ?? '').split('/').at(-1) ?? '',
    target: resolvePath(part, r.getAttribute('Target') ?? ''),
  }))
}

function unzip(data: Uint8Array): Record<string, Uint8Array> {
  const signature = [...data.subarray(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (signature === 'd0cf11e0') {
    throw unreadable('パスワード付き、または旧形式（.xls）のファイルです。Excelで開き、パスワードなしの .xlsx で保存し直してください。')
  }
  if (signature !== '504b0304') throw unreadable('.xlsx 形式ではありません。')
  let total = 0
  try {
    return unzipSync(data, {
      filter: ({ name, originalSize }) => {
        if (!/\.(xml|rels)$/i.test(name) || /\/(drawings|charts|media|printerSettings)\//.test(name)) return false
        total += originalSize
        if (total > MAX_UNCOMPRESSED_BYTES) throw unreadable('ファイルが大きすぎます。')
        return true
      },
    })
  } catch (error) {
    throw error instanceof AppError ? error : unreadable('ファイルが壊れているか、途中で切れています。')
  }
}

export function readXlsx(data: Uint8Array): SheetData[] {
  const files = unzip(data)
  const workbookPath = relationships(files, '').find((r) => r.type === 'officeDocument')?.target ?? 'xl/workbook.xml'
  const workbook = parseXml(files, workbookPath)
  if (!workbook) throw unreadable('ブックの情報が見つかりません。')

  const parts = relationships(files, workbookPath)
  const partOf = (type: string) => parts.find((p) => p.type === type)?.target ?? ''
  const strings = parseXml(files, partOf('sharedStrings'))
  const date1904 = ['1', 'true'].includes(elements(workbook, 'workbookPr')[0]?.getAttribute('date1904') ?? '')
  const context: Context = {
    strings: strings ? elements(strings, 'si').map(richText) : [],
    dates: dateStyles(parseXml(files, partOf('styles'))),
    dateOffset: date1904 ? 1462 : 0,
  }

  const sheets = elements(workbook, 'sheet').flatMap((sheet): SheetData[] => {
    const id = [...sheet.attributes].find((a) => a.localName === 'id' && a.name !== 'id')?.value
    const part = parts.find((p) => p.id === id)
    if (part?.type !== 'worksheet') return []
    const document = parseXml(files, part.target)
    return document ? [{ name: sheet.getAttribute('name') ?? '', rows: readSheet(document, context) }] : []
  })
  if (sheets.length === 0) throw unreadable('シートがありません。')
  return sheets
}
