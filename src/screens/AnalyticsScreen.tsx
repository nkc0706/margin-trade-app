import { ChartLine } from 'lucide-react'
import { useMemo, useState } from 'react'
import { todayJst } from '../domain/dates.ts'
import { formatFixed, formatRate, formatYen } from '../domain/numbers.ts'
import type { DateRange, GroupStats } from '../domain/stats.ts'
import { ALL_PERIOD, computeStats, monthRange, yearRange } from '../domain/stats.ts'
import { useAppData } from '../ui/AppData.tsx'
import { EquityChart, MonthlyChart } from '../ui/charts.tsx'
import { Card, EmptyState, Fold, formatRatio, Notice, Pnl, RValue, Segmented, Stat, TextField } from '../ui/components.tsx'

type Period = 'all' | 'year' | 'month' | 'custom'

const rate = (value: number | null) => (value === null ? '—' : formatRate(value))

function rangeOf(period: Period, custom: { from: string; to: string }): DateRange {
  if (period === 'year') return yearRange(todayJst())
  if (period === 'month') return monthRange(todayJst())
  if (period === 'custom') return { from: custom.from || null, to: custom.to || null }
  return ALL_PERIOD
}

function GroupTable({ groups, first, labelOf }: { groups: GroupStats[]; first: string; labelOf: (group: GroupStats) => string }) {
  return (
    <div className="table-scroll">
      <table className="table table-compact">
        <thead>
          <tr>
            <th scope="col">{first}</th>
            <th scope="col">決済</th>
            <th scope="col">勝率</th>
            <th scope="col">平均R</th>
            <th scope="col">損益(円)</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.key}>
              <td className="wrap">{labelOf(group)}</td>
              <td>{group.closed}</td>
              <td>{rate(group.winRate)}</td>
              <td>{group.averageR === null ? '—' : formatFixed(group.averageR, 2, { signed: true })}</td>
              <td>
                <Pnl value={group.realizedPnl} bare />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const SIDE_ROWS: [string, (group: GroupStats) => React.ReactNode][] = [
  ['取引数', (g) => `${g.trades}件`],
  ['決済済み', (g) => `${g.closed}件`],
  ['勝率', (g) => rate(g.winRate)],
  ['実現損益', (g) => <Pnl value={g.realizedPnl} />],
  ['平均利益', (g) => <Pnl value={g.averageWin} />],
  ['平均損失', (g) => <Pnl value={g.averageLoss} />],
  ['平均実現R', (g) => <RValue value={g.averageR} />],
  ['PF', (g) => formatRatio(g.profitFactor)],
]

export function AnalyticsScreen() {
  const { views } = useAppData()
  const [period, setPeriod] = useState<Period>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const stats = useMemo(() => computeStats(views, rangeOf(period, custom)), [views, period, custom])

  if (views.length === 0) {
    return (
      <EmptyState icon={ChartLine} title="集計できる取引がまだありません">
        <p className="body-text">取引を登録して決済すると、ここに成績が表示されます。</p>
      </EmptyState>
    )
  }

  return (
    <div className="stack">
      <Card>
        <div className="fields">
          <Segmented
            label="集計期間"
            compact
            options={[
              { value: 'all', label: '全期間' },
              { value: 'year', label: '今年' },
              { value: 'month', label: '今月' },
              { value: 'custom', label: '指定' },
            ]}
            value={period}
            onChange={(value) => value !== '' && setPeriod(value)}
          />
          {period === 'custom' && (
            <div className="fields-2">
              <TextField label="開始日" type="date" value={custom.from} max={custom.to || undefined} onChange={(from) => setCustom({ ...custom, from })} />
              <TextField label="終了日" type="date" value={custom.to} min={custom.from || undefined} onChange={(to) => setCustom({ ...custom, to })} />
            </div>
          )}
        </div>
      </Card>

      <Card title="累積実現損益">
        {stats.equity.length > 0 ? (
          <EquityChart key={period} points={stats.equity} />
        ) : (
          <p className="body-text">この期間に決済した取引はありません。</p>
        )}
        {stats.partialPnl !== 0 && (
          <p className="caption" style={{ marginTop: 8 }}>
            うち建玉中の部分決済 <Pnl value={stats.partialPnl} />
          </p>
        )}
      </Card>

      <Card title="成績">
        <dl className="stats">
          <Stat label="総取引数" note={`建玉中 ${stats.open}件`}>
            {stats.trades}件
          </Stat>
          <Stat label="決済済み取引" note={`勝${stats.wins}・負${stats.losses}${stats.draws > 0 ? `・分${stats.draws}` : ''}`}>
            {stats.closed}件
          </Stat>
          <Stat label="勝率">{rate(stats.winRate)}</Stat>
          <Stat label="プロフィットファクター">{formatRatio(stats.profitFactor)}</Stat>
          <Stat label="平均利益">
            <Pnl value={stats.averageWin} />
          </Stat>
          <Stat label="平均損失">
            <Pnl value={stats.averageLoss} />
          </Stat>
          <Stat label="平均実現R">
            <RValue value={stats.averageR} />
          </Stat>
          <Stat label="平均予定RR">{formatRatio(stats.averagePlannedRR)}</Stat>
          <Stat label="最大ドローダウン">
            <Pnl value={-stats.maxDrawdown || 0} />
          </Stat>
          <Stat label="ルール遵守率" note={`評価済み ${stats.ruleEvaluated}件中 ${stats.ruleFollowed}件`}>
            {rate(stats.ruleRate)}
          </Stat>
          <Stat label="コスト合計">{formatYen(stats.totalCost)}</Stat>
          <Stat label="実現損益">
            <Pnl value={stats.realizedPnl} />
          </Stat>
        </dl>
      </Card>

      <Card title="買建と売建の比較">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">項目</span>
              </th>
              <th scope="col">買建</th>
              <th scope="col">売建</th>
            </tr>
          </thead>
          <tbody>
            {SIDE_ROWS.map(([label, show]) => (
              <tr key={label}>
                <td>{label}</td>
                <td>{show(stats.bySide.long)}</td>
                <td>{show(stats.bySide.short)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {stats.byMonth.length > 0 && (
        <Card title="月別成績">
          <MonthlyChart months={stats.byMonth} />
          <GroupTable groups={stats.byMonth.toReversed()} first="月" labelOf={(g) => g.key.replace('-', '/')} />
        </Card>
      )}
      {stats.bySymbol.length > 0 && (
        <Card title="銘柄別成績">
          <GroupTable groups={stats.bySymbol} first="銘柄" labelOf={(g) => `${g.key} ${g.label}`} />
        </Card>
      )}

      <Notice>すべて確定した損益だけの集計です。建玉中の含み損益は含みません。</Notice>
      <Fold title="集計の定義">
        <div className="body-text">
          <p>・実現損益は、部分決済を含む決済1回ごとに、決済日で計上します。</p>
          <p>・勝率、平均利益・損失、平均実現R、PF、ルール遵守率は、全株の決済が終わった取引を1件として数えます。部分決済を何回しても1件です。</p>
          <p>・損益がちょうど0円の取引は引き分けとし、勝率の分母に含めます。</p>
          <p>・取引数と平均予定RRは、エントリー日で数えます。</p>
          <p>・最大ドローダウンは、累積実現損益が最高額から最も大きく下がった幅です。</p>
          <p>・部分決済のうち1回でもルールを守れていなければ、その取引は遵守に数えません。</p>
        </div>
      </Fold>
    </div>
  )
}
