import type { Exit, Trade } from '../domain/types.ts'
import type { AppDatabase } from './database.ts'
import type { Environment } from './environment.ts'
import { AppError } from './errors.ts'
import { newId } from './repository.ts'

/** テストモードで画面を試すための架空の取引。本番のデータベースには書き込めない */

function assertTestMode(environment: Environment) {
  if (environment !== 'test') throw new AppError('この操作はテストモードでだけ使えます。')
}

const SYMBOLS = [
  ['7203', 'トヨタ自動車', 2850],
  ['6758', 'ソニーグループ', 4120],
  ['8306', '三菱UFJフィナンシャル・グループ', 2310],
  ['9984', 'ソフトバンクグループ', 9480],
  ['285A', 'キオクシアホールディングス', 3260],
  ['7011', '三菱重工業', 3895],
] as const

/** 毎回同じ結果になる疑似乱数（0以上1未満） */
function createRandom(seed: number) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

const DAY_MS = 86_400_000
const at = (epoch: number) => `${new Date(epoch).toISOString().slice(0, 16)}:00+09:00`
/** 株価は0.5円刻みに丸める */
const price = (value: number) => Math.round(value * 2) / 2

export function createSampleData(today: string, count = 36): { trades: Trade[]; exits: Exit[] } {
  const random = createRandom(20261225)
  const start = Date.parse(`${today}T00:00:00Z`) - count * 5 * DAY_MS
  const trades: Trade[] = []
  const exits: Exit[] = []

  for (let i = 0; i < count; i++) {
    const [code, name, base] = SYMBOLS[Math.floor(random() * SYMBOLS.length)]!
    const side = random() < 0.65 ? 'long' : 'short'
    const direction = side === 'long' ? 1 : -1
    const entryPrice = price(base * (0.94 + random() * 0.12))
    const risk = price(10 + random() * 14)
    const reward = price(risk * (1.4 + random() * 1.4))
    const qty = random() < 0.25 ? 200 : 100
    let day = start + i * 5 * DAY_MS
    while ([0, 6].includes(new Date(day).getUTCDay())) day += DAY_MS
    const entry = day + (9 * 60 + Math.floor(random() * 330)) * 60_000
    const created = new Date(entry - 9 * 3_600_000).toISOString()
    const meta = { createdAt: created, updatedAt: created, editedAt: null }
    const id = newId()
    trades.push({
      ...meta,
      id,
      importedFrom: null,
      entryAt: at(entry),
      code,
      name,
      side,
      entryPrice,
      stopPrice: price(entryPrice - direction * risk),
      targetPrice: price(entryPrice + direction * reward),
      qty,
      maxHoldDays: 5,
      reason: side === 'long' ? '25日移動平均線での反発を確認。出来高も増加。' : '直近高値で上値が重く、陰線が続いた。',
      expectedMove: '3営業日以内に目標価格へ到達する想定。',
      invalidation: '損切り価格を終値で超えた場合。',
      confidence: 1 + Math.floor(random() * 5),
      riskLimit: 2300,
      riskOverReason: '',
    })
    if (i >= count - 3) continue

    const won = random() < 0.54
    const move = won ? reward * (0.6 + random() * 0.4) : -risk * (0.7 + random() * 0.3)
    const parts = qty === 200 ? 2 : 1
    for (let part = 0; part < parts; part++) {
      const exitTime = entry + (1 + part) * DAY_MS
      const exitPrice = price(entryPrice + direction * (part === 0 ? move : move * 0.6))
      const followed = random() < 0.85
      exits.push({
        ...meta,
        id: newId(),
        tradeId: id,
        exitAt: at(exitTime),
        price: exitPrice,
        qty: qty / parts,
        cost: 40 + Math.floor(random() * 80),
        costDetail: null,
        excursionMode: 'price',
        mfe: price(entryPrice + direction * Math.max(move, risk * 0.4) * 1.1),
        mae: price(entryPrice - direction * Math.max(-move, risk * 0.3)),
        outcome: won ? '的中' : '不的中',
        basis: won ? '有効' : '一部有効',
        retry: won ? '再試行する' : '条件付きで再試行',
        rule: followed ? '遵守' : '一部逸脱',
        ruleOk: followed,
        memo: won ? '計画どおりに利確できた。' : '損切りは計画どおり。エントリーが早かった。',
      })
    }
  }
  return { trades, exits }
}

export async function addSampleData(db: AppDatabase, environment: Environment, today: string): Promise<void> {
  assertTestMode(environment)
  const { trades, exits } = createSampleData(today)
  await db.transaction('rw', db.trades, db.exits, async () => {
    await db.trades.bulkAdd(trades)
    await db.exits.bulkAdd(exits)
  })
}

export async function clearTestData(db: AppDatabase, environment: Environment): Promise<void> {
  assertTestMode(environment)
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((table) => table.clear())))
}
