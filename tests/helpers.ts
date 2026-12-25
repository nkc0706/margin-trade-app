import type { AppDatabase } from '../src/data/database.ts'
import { createDatabase } from '../src/data/database.ts'
import { buildTradeView } from '../src/domain/calc.ts'
import type { Exit, ExitInput, Trade, TradeInput } from '../src/domain/types.ts'

/** テストごとに独立したデータベース。本番の名前とは決して重ならない */
export const openTestDatabase = (): AppDatabase => createDatabase(`unit-test-${crypto.randomUUID()}`)

export const tradeInput = (patch: Partial<TradeInput> = {}): TradeInput => ({
  entryAt: '2026-12-01T09:05:00+09:00',
  code: '7203',
  name: 'トヨタ自動車',
  side: 'long',
  entryPrice: 2300,
  stopPrice: 2280,
  targetPrice: 2340,
  qty: 100,
  maxHoldDays: 5,
  reason: '25日線での反発',
  expectedMove: '前回高値まで上昇',
  invalidation: '安値を終値で割る',
  confidence: 4,
  riskLimit: 2300,
  riskOverReason: '',
  ...patch,
})

export const exitInput = (patch: Partial<ExitInput> = {}): ExitInput => ({
  exitAt: '2026-12-02T14:30:00+09:00',
  price: 2330,
  qty: 100,
  cost: 0,
  costDetail: null,
  excursionMode: 'amount',
  mfe: null,
  mae: null,
  outcome: '的中',
  basis: '有効',
  retry: '再試行する',
  rule: '遵守',
  ruleOk: true,
  memo: '',
  ...patch,
})

let serial = 0
const meta = () => {
  const at = new Date(Date.UTC(2026, 0, 1) + serial++).toISOString()
  return { createdAt: at, updatedAt: at, editedAt: null }
}

export const trade = (patch: Partial<Trade> = {}): Trade => ({
  ...tradeInput(),
  ...meta(),
  id: crypto.randomUUID(),
  importedFrom: null,
  ...patch,
})

export const exit = (tradeId: string, patch: Partial<Exit> = {}): Exit => ({
  ...exitInput(),
  ...meta(),
  id: crypto.randomUUID(),
  tradeId,
  ...patch,
})

/** 取引と決済をまとめて作り、計算済みの形で返す */
export const view = (tradePatch: Partial<Trade> = {}, exitPatches: Partial<Exit>[] = []) => {
  const t = trade(tradePatch)
  return buildTradeView(t, exitPatches.map((patch) => exit(t.id, patch)))
}
