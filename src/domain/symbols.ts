import type { Trade } from './types.ts'

/**
 * 銘柄名の入力補助に使う初期リスト（既存の jp-stock-replay の銘柄マスターから引用）。
 * 一度登録した銘柄は取引記録から補完されるため、ここに無い銘柄も2回目からは自動入力になる。
 */
const BUILT_IN: Record<string, string> = {
  '2160': 'ジーエヌアイグループ',
  '3697': 'SHIFT',
  '4063': '信越化学工業',
  '4385': 'メルカリ',
  '4483': 'JMDC',
  '4502': '武田薬品工業',
  '4568': '第一三共',
  '4592': 'サンバイオ',
  '5032': 'ANYCOLOR',
  '5253': 'カバー',
  '5401': '日本製鉄',
  '6098': 'リクルートホールディングス',
  '6146': 'ディスコ',
  '6367': 'ダイキン工業',
  '6501': '日立製作所',
  '6758': 'ソニーグループ',
  '6861': 'キーエンス',
  '6902': 'デンソー',
  '6920': 'レーザーテック',
  '6954': 'ファナック',
  '7011': '三菱重工業',
  '7095': 'Macbee Planet',
  '7203': 'トヨタ自動車',
  '7267': '本田技研工業',
  '7974': '任天堂',
  '8031': '三井物産',
  '8035': '東京エレクトロン',
  '8058': '三菱商事',
  '8306': '三菱UFJフィナンシャル・グループ',
  '8316': '三井住友フィナンシャルグループ',
  '8411': 'みずほフィナンシャルグループ',
  '9020': '東日本旅客鉄道',
  '9101': '日本郵船',
  '9166': 'GENDA',
  '9432': 'NTT',
  '9433': 'KDDI',
  '9983': 'ファーストリテイリング',
  '9984': 'ソフトバンクグループ',
}

export interface SymbolEntry {
  code: string
  name: string
}

/** 利用者が実際に付けた名前を優先する。trades は新しい順 */
export function findSymbolName(code: string, trades: Trade[]): string | null {
  return trades.find((t) => t.code === code && t.name !== '')?.name ?? BUILT_IN[code] ?? null
}

/** 直近に取引した銘柄（重複なし・新しい順） */
export function recentSymbols(trades: Trade[], limit: number): SymbolEntry[] {
  const seen = new Map<string, SymbolEntry>()
  for (const { code, name } of trades) {
    if (!seen.has(code)) seen.set(code, { code, name })
    if (seen.size >= limit) break
  }
  return [...seen.values()]
}
