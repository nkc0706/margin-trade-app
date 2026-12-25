import type { TradeView } from '../domain/calc.ts'
import type { ExcelTemplate } from '../data/settings.ts'
import type { TableColumn, TableContext } from './historyTable.ts'
import { exitColumns, exitRows, historyColumns } from './historyTable.ts'

/** 数式として実行されるおそれのある文字で始まる文章は、先頭に ' を付けて文字列扱いにする */
const guardFormula = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text)

const quote = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)

function csvValue(value: string | number | null, format: TableColumn<unknown>['format']): string {
  if (value === null) return ''
  if (typeof value === 'number') return String(value)
  if (format === 'datetime') return value.slice(0, 16).replaceAll('-', '/').replace('T', ' ')
  if (format === 'date') return value.slice(0, 10).replaceAll('-', '/')
  if (format === 'time') return value.slice(11, 16)
  return quote(guardFormula(value))
}

function toCsv<Row>(columns: TableColumn<Row>[], rows: Row[], context: TableContext): string {
  const lines = [
    columns.map((c) => quote(c.header)),
    ...rows.map((row, i) => columns.map((c) => csvValue(c.value(row, i, context), c.format))),
  ]
  // Excelが文字化けせずに開けるよう BOM を付け、改行は CRLF にする
  return `\ufeff${lines.map((line) => line.join(',')).join('\r\n')}\r\n`
}

/** 1取引1行。古い取引が先頭 */
export const historyCsv = (views: TradeView[], context: TableContext, template: ExcelTemplate | null): string =>
  toCsv(historyColumns(template, context.environment), views.toReversed(), context)

/** 1決済1行。部分決済を1回ずつ確認したいとき用 */
export const exitsCsv = (views: TradeView[], context: TableContext): string =>
  toCsv(
    exitColumns(context.environment),
    exitRows(views).sort((a, b) => a.exit.exit.exitAt.localeCompare(b.exit.exit.exitAt)),
    context,
  )

/** RFC 4180 形式のCSVを表へ分解する */
export function parseCsv(source: string): string[][] {
  const text = source.replace(/^\ufeff/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i + 1] === '"') {
        field += '"'
        i++
      } else quoted = false
    } else if (char === '"' && field === '') quoted = true
    else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += char
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** 日本語のExcelが保存するCSVは Shift_JIS のことがあるため、UTF-8として読めなければそちらで読む */
export function decodeCsv(data: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('shift_jis').decode(data)
  }
}
