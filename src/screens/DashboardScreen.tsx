import { useLiveQuery } from 'dexie-react-hooks'
import { DRAFT_KEY } from '../data/repository.ts'
import type { AppSettings } from '../data/settings.ts'
import type { TradeView } from '../domain/calc.ts'
import { diffDays, todayJst } from '../domain/dates.ts'
import { formatRate, formatYen, sum } from '../domain/numbers.ts'
import { computeStats, dayRange, monthRange } from '../domain/stats.ts'
import { db, useAppData } from '../ui/AppData.tsx'
import { EquityChart } from '../ui/charts.tsx'
import { Button, Card, formatRatio, Link, ListLink, Notice, Pnl, RValue, Stat } from '../ui/components.tsx'
import { useBackup } from '../ui/fileExport.tsx'
import { InstallGuide } from '../ui/InstallGuide.tsx'
import { HistoryRow } from './HistoryScreen.tsx'
import { HoldingBadge, holdingStatus } from './PositionsScreen.tsx'

const BACKUP_INTERVAL_DAYS = 7

/** バックアップを促す必要があれば、その理由 */
export function backupReminder(views: TradeView[], { lastBackupAt }: AppSettings, now = Date.now()): string | null {
  const changed = views.filter((v) => lastBackupAt === null || v.trade.updatedAt > lastBackupAt).length
  if (changed === 0) return null
  if (lastBackupAt === null) return `${changed}件の取引が、まだ一度もバックアップされていません。`
  const days = diffDays(todayJst(Date.parse(lastBackupAt)), todayJst(now))
  return days >= BACKUP_INTERVAL_DAYS ? `前回から${days}日たち、${changed}件の取引が変わっています。` : null
}

const DraftNotice = () => (
  <Notice title="入力途中の取引があります">
    <Link className="button button-secondary" to="/entry">
      続きを入力
    </Link>
  </Notice>
)

export function DashboardScreen() {
  const { views, settings } = useAppData()
  const hasDraft = useLiveQuery(() => db.drafts.where('key').equals(DRAFT_KEY.entry).count(), []) ?? 0
  const backup = useBackup()
  const today = todayJst()
  const stats = computeStats(views)
  const month = computeStats(views, monthRange(today))
  const day = computeStats(views, dayRange(today))
  const open = views.filter((v) => v.status === 'open')
  const urgent = open
    .map((view) => ({ view, holding: holdingStatus(view, settings.holdingMode, today) }))
    .filter(({ holding }) => holding.state === 'over' || holding.state === 'today')
  const reminder = backupReminder(views, settings)

  if (views.length === 0) {
    return (
      <div className="stack">
        <InstallGuide />
        {hasDraft > 0 && <DraftNotice />}
        <Card title="最初の取引を記録しましょう">
          <p className="body-text">すでにExcelで記録している場合は、「履歴」シートから取り込めます。</p>
          <div className="stack-tight" style={{ marginTop: 14 }}>
            <Link className="button button-primary" to="/entry">
              新規取引を入力
            </Link>
            <Link className="button button-secondary" to="/settings/import">
              Excelから取り込む
            </Link>
            <Link className="button button-plain" to="/settings/restore">
              バックアップから復元する
            </Link>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="stack">
      <InstallGuide />
      {reminder && (
        <Notice tone="warn" title="バックアップをおすすめします">
          <p>{reminder}</p>
          <Button onClick={() => void backup.create()} disabled={backup.busy}>
            バックアップを作成
          </Button>
        </Notice>
      )}
      {backup.element}
      {hasDraft > 0 && <DraftNotice />}

      <Card title="累積実現損益">
        <p className="hero-value">
          <Pnl value={stats.realizedPnl} />
        </p>
        {stats.equity.length > 1 && <EquityChart points={stats.equity} compact />}
        <dl className="stats" style={{ marginTop: 12 }}>
          <Stat label="今日">
            <Pnl value={day.realizedPnl} />
          </Stat>
          <Stat label="今月">
            <Pnl value={month.realizedPnl} />
          </Stat>
        </dl>
      </Card>

      <Card
        title="建玉のリスク"
        action={
          open.length > 0 && (
            <Link className="field-action" to="/positions">
              建玉を見る
            </Link>
          )
        }
      >
        <dl className="stats">
          <Stat label="建玉">{open.length}件</Stat>
          <Stat label="残りの予定損失" note={`1取引の上限 ${formatYen(settings.riskLimit)}`}>
            {formatYen(sum(open.map((v) => v.remainingRisk)))}
          </Stat>
        </dl>
        {urgent.length > 0 && (
          <ul className="list" style={{ marginTop: 12 }}>
            {urgent.map(({ view, holding }) => (
              <li key={view.trade.id}>
                <ListLink
                  to={`/positions/${view.trade.id}`}
                  title={
                    <span>
                      {view.trade.code} {view.trade.name}
                    </span>
                  }
                  detail={`${holding.days}日目（最大${view.trade.maxHoldDays}日）`}
                  side={<HoldingBadge status={holding} />}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title="成績"
        action={
          <Link className="field-action" to="/analytics">
            くわしく見る
          </Link>
        }
      >
        <dl className="stats">
          <Stat label="勝率" note={`決済済み ${stats.closed}件`}>
            {stats.winRate === null ? '—' : formatRate(stats.winRate)}
          </Stat>
          <Stat label="平均実現R">
            <RValue value={stats.averageR} />
          </Stat>
          <Stat label="プロフィットファクター">{formatRatio(stats.profitFactor)}</Stat>
          <Stat label="ルール遵守率">{stats.ruleRate === null ? '—' : formatRate(stats.ruleRate)}</Stat>
        </dl>
      </Card>

      <section>
        <div className="field-head">
          <h2 className="section-title">最近の取引</h2>
          <Link className="field-action" style={{ margin: 0 }} to="/history">
            すべて見る
          </Link>
        </div>
        <ul className="list">
          {views.slice(0, 5).map((view) => (
            <li key={view.trade.id}>
              <HistoryRow view={view} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
