import { describe, expect, it } from 'vitest'
import { exitMetrics, maxQtyWithinLimit, planMetrics } from '../src/domain/calc.ts'
import { holdingDays, holdingDeadline, isTradingDay } from '../src/domain/calendar.ts'
import { addDays, formatShortDateTime, inputToJst, nowInput, todayJst } from '../src/domain/dates.ts'
import { formatFixed, formatYen, parseNumberText } from '../src/domain/numbers.ts'
import { exitInput, view } from './helpers.ts'

const long = { side: 'long', entryPrice: 2300, stopPrice: 2280 } as const
const short = { side: 'short', entryPrice: 2300, stopPrice: 2320 } as const

describe('買建損益', () => {
  it('(決済価格 - エントリー価格) × 決済株数 - コスト', () => {
    expect(exitMetrics(long, exitInput({ price: 2330, qty: 100, cost: 250 }))).toMatchObject({ grossPnl: 3000, pnl: 2750, r: 1.375 })
    expect(exitMetrics(long, exitInput({ price: 2280, qty: 100, cost: 0 }))).toMatchObject({ pnl: -2000, r: -1 })
  })

  it('小数の株価でも浮動小数点誤差が出ない', () => {
    // 素のJavaScriptでは (2345.1 - 2344.8) * 300 = 89.99999999994543
    expect(exitMetrics({ side: 'long', entryPrice: 2344.8, stopPrice: 2344.7 }, exitInput({ price: 2345.1, qty: 300, cost: 0.1 }))).toMatchObject({
      grossPnl: 90,
      pnl: 89.9,
      riskAmount: 30,
    })
  })
})

describe('売建損益', () => {
  it('(エントリー価格 - 決済価格) × 決済株数 - コスト', () => {
    expect(exitMetrics(short, exitInput({ price: 2270, qty: 100, cost: 250 }))).toMatchObject({ grossPnl: 3000, pnl: 2750, r: 1.375 })
    expect(exitMetrics(short, exitInput({ price: 2320, qty: 100, cost: 0 }))).toMatchObject({ pnl: -2000, r: -1 })
  })

  it('予定RRの利益幅も売建の向きで計算する', () => {
    expect(planMetrics({ ...short, targetPrice: 2250, qty: 100 })).toMatchObject({ riskPerShare: 20, plannedLoss: 2000, plannedProfit: 5000, plannedRR: 2.5 })
  })
})

describe('ゼロ除算', () => {
  it('損切り価格がエントリー価格と同じなら、RRとRは null になる', () => {
    expect(planMetrics({ side: 'long', entryPrice: 1000, stopPrice: 1000, targetPrice: 1100, qty: 100 })).toMatchObject({ riskPerShare: 0, plannedLoss: 0, plannedRR: null })
    const result = exitMetrics({ side: 'long', entryPrice: 1000, stopPrice: 1000 }, exitInput({ price: 1100, mfe: 500, mae: 100 }))
    expect(result).toMatchObject({ pnl: 10000, r: null, mfeR: null, maeR: null })
    expect(maxQtyWithinLimit(0, 2300)).toBeNull()
  })

  it('利確価格が利益方向になければ予定RRは計算しない', () => {
    expect(planMetrics({ ...long, targetPrice: 2290, qty: 100 }).plannedRR).toBeNull()
  })
})

describe('MFE・MAE', () => {
  it('価格入力は売買の向きに応じて金額へ換算する', () => {
    expect(exitMetrics(long, exitInput({ excursionMode: 'price', mfe: 2340, mae: 2290 }))).toMatchObject({ mfeAmount: 4000, maeAmount: 1000, mfeR: 2, maeR: -0.5 })
    expect(exitMetrics(short, exitInput({ excursionMode: 'price', mfe: 2260, mae: 2310 }))).toMatchObject({ mfeAmount: 4000, maeAmount: 1000, mfeR: 2, maeR: -0.5 })
  })

  it('MAEを正負どちらで渡しても、Rは必ず負（二重にマイナスを付けない）', () => {
    expect(exitMetrics(long, exitInput({ mae: 1000 })).maeR).toBe(-0.5)
    expect(exitMetrics(long, exitInput({ mae: -1000 })).maeR).toBe(-0.5)
  })

  it('一度も不利にならなければ 0 で、-0 にはならない', () => {
    const { maeAmount, maeR } = exitMetrics(long, exitInput({ excursionMode: 'price', mae: 2305 }))
    expect(maeAmount).toBe(0)
    expect(Object.is(maeR, 0)).toBe(true)
  })
})

describe('部分決済と全決済', () => {
  it('未決済数量が0になるまでは建玉中のまま', () => {
    const partial = view({ qty: 300 }, [{ qty: 100, price: 2330 }])
    expect(partial).toMatchObject({ status: 'open', isPartiallyClosed: true, remainingQty: 200, closedAt: null, remainingRisk: 4000 })
    // 実現Rの分母は、決済した100株分のリスク（2,000円）だけ
    expect(partial.realizedR).toBe(1.5)
  })

  it('複数回の決済を合算し、最後の決済で決済済みになる', () => {
    const closed = view({ qty: 300 }, [
      { qty: 100, price: 2280, cost: 50, exitAt: '2026-12-04T10:00:00+09:00' },
      { qty: 200, price: 2340, cost: 100, exitAt: '2026-12-02T10:00:00+09:00' },
    ])
    expect(closed).toMatchObject({
      status: 'closed',
      remainingQty: 0,
      realizedPnl: 5850,
      realizedR: 0.975,
      averageExitPrice: 2320,
      totalCost: 150,
      closedAt: '2026-12-04T10:00:00+09:00',
    })
  })
})

describe('リスク管理', () => {
  it('上限ちょうどは超過とみなさない', () => {
    expect(view({ entryPrice: 2300, stopPrice: 2277, qty: 100, riskLimit: 2300 }).overLimit).toBe(false)
    expect(view({ entryPrice: 2300, stopPrice: 2276.9, qty: 100, riskLimit: 2300 }).overLimit).toBe(true)
  })

  it('上限に収まる最大株数を100株単位で切り捨てる', () => {
    expect(maxQtyWithinLimit(7, 2300)).toBe(300)
    expect(maxQtyWithinLimit(0.1, 30)).toBe(300)
    expect(maxQtyWithinLimit(30, 2300)).toBe(0)
  })
})

describe('日本時間と営業日', () => {
  it('端末が日本以外のタイムゾーンでも日本時間になる', () => {
    expect(process.env.TZ).toBe('America/New_York')
    const now = Date.parse('2026-12-24T16:30:00Z')
    expect(nowInput(now)).toBe('2026-12-25T01:30')
    expect(todayJst(now)).toBe('2026-12-25')
    expect(formatShortDateTime('2026-12-25T01:30:00+09:00', '2026-12-25')).toBe('12/25(金) 01:30')
  })

  it('存在しない日時を受け付けない', () => {
    expect(inputToJst('2026-02-29T09:00')).toBeNull()
    expect(inputToJst('2028-02-29T09:00')).toBe('2028-02-29T09:00:00+09:00')
    expect(inputToJst('2026-12-25T24:00')).toBeNull()
    expect(inputToJst('0202-12-25T09:00')).toBeNull()
  })

  it.each([
    ['2026-01-12', '成人の日'],
    ['2026-03-20', '春分の日'],
    ['2026-05-06', '憲法記念日の振替休日'],
    ['2026-09-22', '国民の休日'],
    ['2026-09-23', '秋分の日'],
    ['2027-03-22', '春分の日の振替休日'],
    ['2025-05-06', 'みどりの日の振替休日'],
    ['2026-12-31', '大納会後の休業日'],
    ['2027-01-02', '年始の休業日'],
    ['2026-12-26', '土曜'],
    ['2019-04-30', '即位に伴う国民の休日'],
    ['2018-12-24', '平成の天皇誕生日の振替休日'],
  ])('%s（%s）は休場', (date) => {
    expect(isTradingDay(date)).toBe(false)
  })

  it.each(['2026-12-25', '2026-12-30', '2027-01-04', '2026-05-07', '2025-05-07', '2015-08-11', '2019-12-23'])('%s は営業日', (date) => {
    expect(isTradingDay(date)).toBe(true)
  })

  it('エントリー当日を1日目として、休場日を飛ばして数える', () => {
    // 12/29(火)に建てて最大3営業日 → 29, 30, 年末年始を挟んで 1/4
    expect(holdingDeadline('2026-12-29', 3, 'business')).toBe('2027-01-04')
    expect(holdingDays('2026-12-29', '2027-01-03', 'business')).toBe(2)
    expect(holdingDays('2026-12-29', '2027-01-04', 'business')).toBe(3)
    expect(holdingDeadline('2026-12-29', 3, 'calendar')).toBe('2026-12-31')
    expect(holdingDays('2026-12-29', '2026-12-29', 'calendar')).toBe(1)
    // 2019年の10連休をまたぐ
    expect(holdingDeadline('2019-04-26', 2, 'business')).toBe('2019-05-07')
  })

  it('営業日の計算は、1日ずつ数えた結果と必ず一致する（長い期間でも暦日に変わらない）', () => {
    for (const [entry, maxDays] of [['2026-12-25', 1831], ['2018-12-22', 300], ['2027-01-01', 1], ['2020-07-18', 45], ['2024-02-29', 250]] as const) {
      let date: string = entry
      let count = isTradingDay(date) ? 1 : 0
      while (count < maxDays) {
        date = addDays(date, 1)
        if (isTradingDay(date)) count++
      }
      expect(holdingDeadline(entry, maxDays, 'business')).toBe(date)
      expect(holdingDays(entry, date, 'business')).toBe(maxDays)
    }
  })
})

describe('数値の入力と表示', () => {
  it.each([
    ['１，２３４．５', 1234.5],
    ['2,300円', 2300],
    ['−500', -500],
    ['.5', 0.5],
  ])('%s を %d と読む', (text, value) => {
    expect(parseNumberText(text)).toMatchObject({ kind: 'ok', value })
  })

  it.each(['12a', '1.2.3', '--5', '1e5'])('%s は数値として受け付けない', (text) => {
    expect(parseNumberText(text).kind).toBe('invalid')
  })

  it('四捨五入して表示し、-0 を出さない', () => {
    expect(formatYen(-0.4, { signed: true })).toBe('0円')
    expect(formatYen(2500.5, { signed: true })).toBe('+2,501円')
    expect(formatYen(-2500.5)).toBe('-2,501円')
    expect(formatFixed(1.005, 2)).toBe('1.01')
  })
})
