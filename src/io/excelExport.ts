import type { Environment } from '../data/environment.ts'
import type { AppSettings } from '../data/settings.ts'
import type { TradeView } from '../domain/calc.ts'
import { CHOICE_KEYS, CHOICE_TITLE } from '../domain/choices.ts'
import { formatMonth, nowInput } from '../domain/dates.ts'
import type { GroupStats } from '../domain/stats.ts'
import { computeStats } from '../domain/stats.ts'
import { toSerial } from './excelSerial.ts'
import type { TableColumn, TableContext } from './historyTable.ts'
import { exitColumns, exitRows, historyColumns } from './historyTable.ts'
import type { Cell, CellFormat, FreeSheet, HeaderCell, TableSheet } from './xlsxWriter.ts'
import { writeXlsx } from './xlsxWriter.ts'

function toCell(value: string | number | null, format: CellFormat): Cell {
  if (typeof value !== 'string') return { value, format }
  if (format === 'datetime') return { value: toSerial(value), format }
  if (format === 'date') return { value: Math.floor(toSerial(value)), format }
  if (format === 'time') return { value: toSerial(value) % 1, format }
  return { value, format }
}

function tableSheet<Row>(name: string, columns: TableColumn<Row>[], rows: Row[], context: TableContext, frozenColumns: number): TableSheet {
  return {
    name,
    columns,
    frozenColumns,
    rows: rows.map((row, i) => columns.map((c) => toCell(c.value(row, i, context), c.format))),
  }
}

const cell = (value: string | number | null, format: CellFormat = 'text'): Cell => ({ value, format })
const headers = (...labels: string[]): HeaderCell[] => labels.map((header) => ({ header }))

const profitFactorCell = (value: number | null): Cell =>
  value === Number.POSITIVE_INFINITY ? cell('損失なし') : cell(value, 'ratio')

const groupHeaders = (first: string) =>
  headers(first, '取引数', '決済済み', '勝ち', '負け', '勝率', '実現損益', '平均利益', '平均損失', '平均実現R', 'PF')

const groupRow = (label: string, g: GroupStats): Cell[] => [
  cell(label),
  cell(g.trades, 'count'),
  cell(g.closed, 'count'),
  cell(g.wins, 'count'),
  cell(g.losses, 'count'),
  cell(g.winRate, 'rate'),
  cell(g.realizedPnl, 'money'),
  cell(g.averageWin, 'money'),
  cell(g.averageLoss, 'money'),
  cell(g.averageR, 'ratio'),
  profitFactorCell(g.profitFactor),
]

function summarySheet(views: TradeView[]): FreeSheet {
  const s = computeStats(views)
  return {
    name: '集計',
    widths: [30, 13, 11, 9, 9, 9, 13, 12, 12, 11, 11],
    rows: [
      [cell('成績集計', 'title'), cell(`${nowInput().replace('T', ' ')} 時点`)],
      [cell('実現損益は決済日、勝率などは全決済が完了した取引で集計。未決済の含み損益は含みません。')],
      [],
      headers('項目', '値'),
      [cell('総取引数'), cell(s.trades, 'count')],
      [cell('決済済み取引数'), cell(s.closed, 'count')],
      [cell('建玉中の取引数'), cell(s.open, 'count')],
      [cell('勝率'), cell(s.winRate, 'rate')],
      [cell('累積実現損益'), cell(s.realizedPnl, 'money')],
      [cell('　うち建玉中の部分決済'), cell(s.partialPnl, 'money')],
      [cell('コスト合計'), cell(s.totalCost, 'money')],
      [cell('平均利益'), cell(s.averageWin, 'money')],
      [cell('平均損失'), cell(s.averageLoss, 'money')],
      [cell('平均実現R'), cell(s.averageR, 'ratio')],
      [cell('平均予定RR'), cell(s.averagePlannedRR, 'ratio')],
      [cell('プロフィットファクター'), profitFactorCell(s.profitFactor)],
      [cell('最大ドローダウン'), cell(-s.maxDrawdown || 0, 'money')],
      [cell('ルール遵守率'), cell(s.ruleRate, 'rate')],
      [],
      groupHeaders('売買区分'),
      groupRow('買建', s.bySide.long),
      groupRow('売建', s.bySide.short),
      [],
      groupHeaders('月'),
      ...s.byMonth.map((g) => groupRow(formatMonth(g.key), g)),
      [],
      groupHeaders('銘柄'),
      ...s.bySymbol.map((g) => groupRow(`${g.key} ${g.label}`.trim(), g)),
    ],
  }
}

function choicesSheet(settings: AppSettings): FreeSheet {
  const lists = CHOICE_KEYS.map((key) => settings.choices[key].map((c) => c.label))
  const columns = [['買建', '売建'], ...lists, ['1', '2', '3', '4', '5']]
  const height = Math.max(...columns.map((c) => c.length))
  return {
    name: '選択肢',
    widths: [12, 18, 18, 20, 18, 10],
    rows: [
      headers('売買区分', ...CHOICE_KEYS.map((key) => CHOICE_TITLE[key]), '確信度'),
      ...Array.from({ length: height }, (_, i) =>
        columns.map((column, c) => {
          const label = column[i] ?? null
          return c === columns.length - 1 && label !== null ? cell(Number(label), 'count') : cell(label)
        }),
      ),
    ],
  }
}

/** 既存Excelと同じ「履歴」「集計」「選択肢」に、部分決済を1回ずつ記録した「決済明細」を加えて出力する */
export function buildWorkbook(views: TradeView[], settings: AppSettings, environment: Environment): Uint8Array<ArrayBuffer> {
  const context: TableContext = { holdingMode: settings.holdingMode, environment }
  const columns = historyColumns(settings.excelTemplate, environment)
  const nameColumn = columns.findIndex((c) => c.field === 'name')
  const settlements = exitRows(views).sort((a, b) => a.exit.exit.exitAt.localeCompare(b.exit.exit.exitAt))
  return writeXlsx([
    tableSheet('履歴', columns, views.toReversed(), context, nameColumn >= 0 && nameColumn < 5 ? nameColumn + 1 : 0),
    tableSheet('決済明細', exitColumns(environment), settlements, context, 3),
    summarySheet(views),
    choicesSheet(settings),
  ])
}
