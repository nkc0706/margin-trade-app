import type { ChoiceKey } from '../domain/choices.ts'
import type { HistoryField } from './historyTable.ts'
import type { SheetCell, SheetData } from './xlsxReader.ts'
import { EMPTY_CELL } from './xlsxReader.ts'

/*
 * 既存Excelの列見出しから、どの列がアプリのどの項目に当たるかを判定する。
 * 判定結果は画面で確認・変更できる前提で、ここでは候補を出すだけにとどめる。
 */

const SYNONYMS: Record<HistoryField, string[]> = {
  no: ['no', 'no.', '#', '番号', '連番', '通番'],
  entryAt: [
    'エントリー日時', 'エントリー日', 'エントリー年月日', '取得日時', '取得日', '新規日時', '新規日', '新規建日', '建日', '建玉日',
    '約定日時', '約定日', '取引日時', '取引日', '日付', '日時', '年月日',
  ],
  entryTime: ['エントリー時刻', 'エントリー時間', '取得時刻', '約定時刻', '新規時刻', '時刻'],
  code: ['銘柄コード', '証券コード', 'コード', '銘柄cd', '銘柄番号'],
  name: ['銘柄名', '銘柄', '銘柄名称', '会社名'],
  side: ['売買区分', '売買', '売買方向', '買建売建', '買建/売建', '買/売', '建区分', '方向', 'ポジション', '区分'],
  entryPrice: [
    'エントリー価格', 'エントリー値', 'エントリー株価', 'エントリー単価', '取得単価', '取得価格', '取得株価', '建値', '建単価', '建玉単価',
    '新規単価', '新規価格', '約定単価', '約定価格', '買値',
  ],
  stopPrice: [
    '損切り価格', '損切価格', '損切り株価', '損切り値', '損切りライン', '損切り', '損切', 'ロスカット価格', 'ロスカット', 'ストップ価格',
    'ストップ', '逆指値', 'sl',
  ],
  targetPrice: [
    '想定利確価格', '利確価格', '利確予定価格', '利確目標価格', '利確目標', '目標価格', '利食い価格', '想定利確', '利確', 'tp',
  ],
  qty: ['株数', '建株数', '数量', '建玉数量', '建玉数', 'エントリー株数', '取得株数', '約定株数', '約定数量'],
  maxHoldDays: ['最大保有日数', '最大保有期間', '最大保有', '保有上限日数', '保有日数上限', '最長保有日数', '保有期限'],
  reason: ['エントリー理由', 'エントリー根拠', '取引理由', '売買理由', '仕掛け理由', '理由', '根拠'],
  expectedMove: ['想定値動き', '想定される値動き', '値動き想定', '値動きの想定', '予想値動き', '想定シナリオ', 'シナリオ', '予想'],
  invalidation: ['無効化条件', '無効条件', 'シナリオ無効化条件', '撤退条件', '否定条件', '失効条件', '無効化'],
  confidence: ['確信度', '自信度', '信頼度', '確度'],
  exitAt: [
    '決済日時', '決済日', '決済年月日', '返済日時', '返済日', '手仕舞い日時', '手仕舞い日', 'エグジット日時', 'エグジット日',
    'イグジット日時', 'イグジット日', '売却日時', '売却日',
  ],
  exitTime: ['決済時刻', '決済時間', '返済時刻', 'エグジット時刻', 'イグジット時刻'],
  exitPrice: [
    '決済価格', '決済値', '決済株価', '決済単価', '返済価格', '返済単価', '返済値', 'エグジット価格', 'イグジット価格', '手仕舞い価格',
    '売却価格', '売却単価', '売値',
  ],
  exitQty: ['決済株数', '決済数量', '返済株数', '返済数量', '売却株数'],
  cost: [
    '手数料等', '手数料等のコスト', '手数料等コスト', '手数料・金利', '手数料/金利', '手数料金利等', '手数料', '取引コスト', 'コスト',
    '諸費用', '諸経費', '費用', '経費',
  ],
  mfe: ['mfe', 'mfe(円)', 'mfe金額', 'mfe価格', 'mfe株価', '最大含み益', '最大順行幅', '最大順行'],
  mae: ['mae', 'mae(円)', 'mae金額', 'mae価格', 'mae株価', '最大含み損', '最大逆行幅', '最大逆行'],
  outcome: ['予想結果', '予想の結果', '予想的中', '結果判定', '結果'],
  basis: ['根拠評価', '根拠の評価', '根拠の有効性', '根拠判定'],
  retry: ['再試行判断', '再試行可否', '再試行', '再エントリー判断', '再エントリー'],
  rule: ['ルール遵守', 'ルール順守', 'ルール遵守の有無', 'ルール', '遵守'],
  memo: ['振り返りメモ', '振り返り', 'ふりかえり', '反省点', '反省', 'メモ', '備考', 'コメント', '気づき'],
  riskPerShare: ['1株あたりリスク', '1株当たりリスク', '1株リスク', '一株リスク', 'リスク幅', '損切り幅', '1株損失'],
  plannedLoss: ['予定損失', '予定損失額', '想定損失', '想定損失額', '最大損失', '許容損失', 'リスク金額', '初期リスク'],
  plannedProfit: ['予定利益', '想定利益', '想定利益額', '期待利益'],
  plannedRR: ['予定rr', '想定rr', '計画rr', 'rr', 'rr比', 'rr比率', 'リスクリワード', 'リスクリワード比'],
  pnl: ['実現損益', '確定損益', '実損益', '純損益', '最終損益', '損益額', '損益'],
  realizedR: ['実現r', '実現r倍数', '結果r', '損益r', 'r倍数', 'r値', 'r'],
  mfeR: ['mfe(r)', 'mfe(r換算)', 'mfer', 'mfe_r', 'mfer換算', 'mfer倍数'],
  maeR: ['mae(r)', 'mae(r換算)', 'maer', 'mae_r', 'maer換算', 'maer倍数'],
  status: ['状態', 'ステータス', '建玉状態'],
  remainingQty: ['未決済株数', '残り株数', '残株数', '残数'],
  exitCount: ['決済回数', '決済回'],
  holdDays: ['保有日数', '実保有日数', '保有期間'],
  riskLimit: ['損失上限(登録時)', '予定損失上限', '損失上限'],
  riskOverReason: ['上限超過の理由', '上限超過理由', '超過理由'],
  createdAt: ['登録日時', '記録日時', '入力日時'],
  editedAt: ['修正日時', '更新日時'],
  importedFrom: ['取り込み元'],
  id: ['取引id', '取引番号', 'tradeid', 'id'],
  environment: ['データ区分'],
}

/** 似た名前でも意味が違うため、部分一致で割り当ててはいけない見出し */
const UNRELATED = /(率|累積|累計|合計|平均|前日|現在値|時価|評価損益|含み損益)/

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\s:：]/g, '')

const withoutNotes = (text: string) => text.replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】|〔[^〕]*〕|<[^>]*>/g, '')

const SCORE = { exact: 100, exactWithoutNotes: 90, startsWith: 60, includes: 40 } as const

function score(header: string, synonym: string): number {
  if (header === synonym) return SCORE.exact
  const bare = withoutNotes(header)
  if (bare === '' || UNRELATED.test(bare)) return 0
  if (bare === synonym) return SCORE.exactWithoutNotes
  if (synonym.length < 3) return 0
  if (bare.startsWith(synonym)) return SCORE.startsWith
  return bare.includes(synonym) ? SCORE.includes : 0
}

/** 列ごとの項目。判断できない列は null */
export function matchHeaders(headers: string[]): (HistoryField | null)[] {
  const candidates = headers.flatMap((header, column) => {
    const text = normalize(header)
    if (text === '') return []
    return (Object.keys(SYNONYMS) as HistoryField[]).flatMap((field) => {
      const best = Math.max(...SYNONYMS[field].map((synonym) => score(text, synonym)))
      return best > 0 ? [{ column, field, best }] : []
    })
  })
  candidates.sort((a, b) => b.best - a.best || a.column - b.column)

  const result: (HistoryField | null)[] = headers.map(() => null)
  const used = new Set<HistoryField>()
  for (const { column, field } of candidates) {
    if (result[column] !== null || used.has(field)) continue
    result[column] = field
    used.add(field)
  }
  return result
}

export const cellText = (cell: SheetCell | undefined): string =>
  cell === undefined || cell.kind === 'empty' || cell.kind === 'error' || cell.kind === 'uncalculated' ? '' : String(cell.value).trim()

const HEADER_SCAN_ROWS = 40
/** 見出しとみなすために必要な、見覚えのある列の数 */
const MIN_KNOWN_HEADERS = 4

export interface HeaderLocation {
  /** 0始まりの行番号 */
  row: number
  known: number
}

/** 表題や注意書きの下に見出しがあるシートにも対応するため、最も項目名らしい行を探す */
export function findHeaderRow(sheet: SheetData): HeaderLocation | null {
  let best: HeaderLocation | null = null
  for (const [row, cells] of sheet.rows.slice(0, HEADER_SCAN_ROWS).entries()) {
    const known = matchHeaders(cells.map(cellText)).filter((field) => field !== null).length
    if (known >= MIN_KNOWN_HEADERS && known > (best?.known ?? 0)) best = { row, known }
  }
  return best
}

/** 「履歴」シートを優先し、無ければ見出しが最もよく一致するシートを選ぶ */
export function findHistorySheet(sheets: SheetData[]): number {
  const named = sheets.findIndex((s) => s.name.normalize('NFKC').trim() === '履歴' && findHeaderRow(s))
  if (named >= 0) return named
  const scores = sheets.map((s) => findHeaderRow(s)?.known ?? 0)
  return scores.indexOf(Math.max(...scores))
}

const CHOICE_FIELDS: ChoiceKey[] = ['outcome', 'basis', 'retry', 'rule']

const transpose = (rows: SheetCell[][]): SheetCell[][] => {
  const width = Math.max(0, ...rows.map((r) => r.length))
  return Array.from({ length: width }, (_, c) => rows.map((r) => r[c] ?? EMPTY_CELL))
}

/** 「選択肢」シートから評価項目の選択肢を読み取る（縦並び・横並びのどちらにも対応） */
export function readChoiceSheet(sheets: SheetData[]): Partial<Record<ChoiceKey, string[]>> {
  const sheet = sheets.find((s) => s.name.normalize('NFKC').includes('選択肢'))
  if (!sheet) return {}
  for (const rows of [sheet.rows, transpose(sheet.rows)]) {
    for (let r = 0; r < Math.min(rows.length, HEADER_SCAN_ROWS); r++) {
      const fields = matchHeaders(rows[r]!.map(cellText))
      const lists: Partial<Record<ChoiceKey, string[]>> = {}
      fields.forEach((field, column) => {
        const key = CHOICE_FIELDS.find((k) => k === field)
        if (!key) return
        const labels = rows.slice(r + 1).map((row) => cellText(row[column])).filter((label) => label !== '' && label.length <= 60)
        if (labels.length > 0) lists[key] = [...new Set(labels)]
      })
      if (Object.keys(lists).length > 0) return lists
    }
  }
  return {}
}
