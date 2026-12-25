/** 売買区分。long=買建 / short=売建 */
export type Side = 'long' | 'short'

/** MFE/MAE の入力方法。price=到達した株価 / amount=決済株数分の金額（円） */
export type ExcursionMode = 'price' | 'amount'

/** 日本時間の日時。常に `YYYY-MM-DDTHH:mm:ss+09:00` 形式なので文字列のまま並べ替えできる */
export type JstDateTime = string

/** 日本時間の日付 `YYYY-MM-DD` */
export type JstDate = string

/** 記録の作成・修正時刻（UTCのISO 8601） */
export type Timestamp = string

export interface TradeInput {
  entryAt: JstDateTime
  code: string
  name: string
  side: Side
  entryPrice: number
  stopPrice: number
  targetPrice: number | null
  qty: number
  maxHoldDays: number | null
  reason: string
  expectedMove: string
  invalidation: string
  confidence: number | null
  /** 登録した時点の損失上限。後から設定を変えても当時の判断を検証できるよう取引ごとに残す */
  riskLimit: number
  riskOverReason: string
}

interface RecordMeta {
  id: string
  createdAt: Timestamp
  /** 統合時の新旧判定に使う。取引本体では、決済の追加・修正・削除でも更新する */
  updatedAt: Timestamp
  /** 利用者が内容を修正した日時。一度も修正していなければ null */
  editedAt: Timestamp | null
}

export interface Trade extends TradeInput, RecordMeta {
  /** 取り込み元（例: 「記録.xlsx / 履歴 / 12行目」）。アプリで登録した取引は null */
  importedFrom: string | null
}

/** コストの内訳。支払いは正、受取（配当落調整金など）は負 */
export interface CostDetail {
  fee: number
  interest: number
  stockLoan: number
  other: number
}

export interface ExitInput {
  exitAt: JstDateTime
  price: number
  qty: number
  /** コスト合計。支払いは正、受取は負 */
  cost: number
  costDetail: CostDetail | null
  excursionMode: ExcursionMode
  /** excursionMode が price なら到達株価、amount なら含み益の大きさ（常に0以上） */
  mfe: number | null
  /** excursionMode が price なら到達株価、amount なら含み損の大きさ（常に0以上） */
  mae: number | null
  outcome: string
  basis: string
  retry: string
  rule: string
  /** 遵守率の集計に使う判定。選択肢の名称を後で変えても過去の集計が変わらないよう記録時に確定させる */
  ruleOk: boolean | null
  memo: string
}

/** 1つの建玉に対する1回の決済。部分決済は複数の Exit で表す */
export interface Exit extends ExitInput, RecordMeta {
  tradeId: string
}

/** 取引とその全決済。復元・統合・履歴保存はこの単位で扱う */
export interface TradeBundle {
  trade: Trade
  exits: Exit[]
}

export const SIDE_LABEL: Record<Side, string> = { long: '買建', short: '売建' }
