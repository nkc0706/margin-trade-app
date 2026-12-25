import { describe, expect, it } from 'vitest'
import { computeStats, dayRange, monthRange, yearRange } from '../src/domain/stats.ts'
import { view } from './helpers.ts'

const win = view({ code: '7203', entryAt: '2026-11-02T09:00:00+09:00', qty: 100 }, [
  { qty: 100, price: 2340, exitAt: '2026-11-04T10:00:00+09:00' },
])
const loss = view({ code: '6758', name: 'ソニーグループ', side: 'short', stopPrice: 2320, targetPrice: 2240, entryAt: '2026-11-10T09:00:00+09:00', qty: 100 }, [
  { qty: 100, price: 2320, exitAt: '2026-11-11T10:00:00+09:00', rule: '違反', ruleOk: false },
])
/** 3回に分けて全決済（+1,000 / -2,000 / +3,000 = +2,000） */
const split = view({ code: '7203', entryAt: '2026-11-30T09:00:00+09:00', qty: 300 }, [
  { qty: 100, price: 2310, exitAt: '2026-11-30T10:00:00+09:00' },
  { qty: 100, price: 2280, exitAt: '2026-12-01T10:00:00+09:00', ruleOk: null, rule: '' },
  { qty: 100, price: 2330, exitAt: '2026-12-02T10:00:00+09:00' },
])
/** 200株のうち100株だけ利益確定した建玉 */
const partial = view({ code: '9984', name: 'ソフトバンクグループ', entryAt: '2026-12-03T09:00:00+09:00', qty: 200 }, [
  { qty: 100, price: 2350, exitAt: '2026-12-04T10:00:00+09:00' },
])
const untouched = view({ code: '9984', entryAt: '2026-12-07T09:00:00+09:00', targetPrice: null })

const all = [untouched, partial, split, loss, win]

describe('成績集計', () => {
  const stats = computeStats(all)

  it('部分決済を何回しても取引は1件と数える', () => {
    expect(stats).toMatchObject({ trades: 5, closed: 3, open: 2, wins: 2, losses: 1, draws: 0 })
  })

  it('勝率は決済済み取引だけで計算する', () => {
    expect(stats.winRate).toBeCloseTo(2 / 3)
  })

  it('累積実現損益に部分決済の確定分を含め、内訳を分けて示す', () => {
    // 4,000 - 2,000 + 2,000 + 5,000
    expect(stats.realizedPnl).toBe(9000)
    expect(stats.partialPnl).toBe(5000)
  })

  it('平均・PF・Rは全決済が完了した取引を1件として計算する', () => {
    expect(stats.averageWin).toBe(3000)
    expect(stats.averageLoss).toBe(-2000)
    expect(stats.profitFactor).toBe(3)
    // 2R, -1R, (2000 / 6000)R
    expect(stats.averageR).toBeCloseTo((2 - 1 + 1 / 3) / 3)
  })

  it('平均予定RRは計算できる取引だけで平均する', () => {
    expect(stats.averagePlannedRR).toBeCloseTo((2 + 3 + 2 + 2) / 4)
  })

  it('最大ドローダウンは決済1回ごとの累積損益から求める', () => {
    // 4000 → 2000 → 3000 → 1000 → 4000 → 9000：最大の落ち込みは 4000 → 1000
    expect(stats.equity.map((p) => p.cumulative)).toEqual([4000, 2000, 3000, 1000, 4000, 9000])
    expect(stats.maxDrawdown).toBe(3000)
  })

  it('最初から負けた場合も、開始時の0円からの落ち込みとして数える', () => {
    expect(computeStats([loss]).maxDrawdown).toBe(2000)
  })

  it('ルール遵守率は評価済みの決済済み取引だけで計算する', () => {
    expect(stats).toMatchObject({ ruleEvaluated: 3, ruleFollowed: 2 })
  })

  it('銘柄別・月別・売買別の合計が全体と一致する', () => {
    const total = (groups: { realizedPnl: number; closed: number; trades: number }[]) => ({
      pnl: groups.reduce((a, g) => a + g.realizedPnl, 0),
      closed: groups.reduce((a, g) => a + g.closed, 0),
      trades: groups.reduce((a, g) => a + g.trades, 0),
    })
    const expected = { pnl: 9000, closed: 3, trades: 5 }
    expect(total(stats.bySymbol)).toEqual(expected)
    expect(total(stats.byMonth)).toEqual(expected)
    expect(total([stats.bySide.long, stats.bySide.short])).toEqual(expected)
  })

  it('月別は決済日の月へ計上する', () => {
    expect(stats.byMonth.map((m) => [m.key, m.realizedPnl, m.closed])).toEqual([
      ['2026-11', 3000, 2],
      ['2026-12', 6000, 1],
    ])
  })

  it('期間を絞ると、その期間に決済した分だけを集計する', () => {
    const december = computeStats(all, { from: '2026-12-01', to: '2026-12-31' })
    expect(december).toMatchObject({ trades: 2, closed: 1, realizedPnl: 6000, maxDrawdown: 2000 })
  })

  it('今日・今月の集計に、先の日付で記録した決済を含めない', () => {
    expect(monthRange('2026-12-25')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthRange('2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    const future = view({ entryAt: '2026-12-25T09:00:00+09:00' }, [{ price: 2330, exitAt: '2027-01-04T10:00:00+09:00' }])
    for (const range of [dayRange('2026-12-25'), monthRange('2026-12-25'), yearRange('2026-12-25')]) {
      expect(computeStats([future], range).realizedPnl).toBe(0)
    }
  })

  it('損失がなければPFは無限大、取引がなければ計算しない', () => {
    expect(computeStats([win]).profitFactor).toBe(Number.POSITIVE_INFINITY)
    expect(computeStats([])).toMatchObject({ profitFactor: null, winRate: null, averageR: null, realizedPnl: 0, maxDrawdown: 0 })
  })
})
