import { ChevronRight, Layers } from 'lucide-react'
import type { TradeView } from '../domain/calc.ts'
import type { HoldingMode } from '../domain/calendar.ts'
import { holdingDays, holdingDeadline } from '../domain/calendar.ts'
import { formatShortDate, formatShortDateTime, jstDate, todayJst } from '../domain/dates.ts'
import { formatCount, formatPrice, formatYen, sum } from '../domain/numbers.ts'
import { useAppData } from '../ui/AppData.tsx'
import { Card, EmptyState, formatRatio, Link, Pnl, SideBadge, Stat } from '../ui/components.tsx'

export interface HoldingStatus {
  days: number
  deadline: string | null
  state: 'none' | 'ok' | 'today' | 'over'
}

export function holdingStatus({ trade }: TradeView, mode: HoldingMode, today = todayJst()): HoldingStatus {
  const entry = jstDate(trade.entryAt)
  const days = holdingDays(entry, today, mode)
  if (trade.maxHoldDays === null) return { days, deadline: null, state: 'none' }
  const deadline = holdingDeadline(entry, trade.maxHoldDays, mode)
  return { days, deadline, state: today > deadline ? 'over' : today === deadline ? 'today' : 'ok' }
}

export function HoldingBadge({ status }: { status: HoldingStatus }) {
  if (status.state === 'over') return <span className="badge badge-danger">期限超過</span>
  if (status.state === 'today') return <span className="badge badge-warn">本日が期限</span>
  return null
}

export function PositionCard({ view, mode }: { view: TradeView; mode: HoldingMode }) {
  const { trade } = view
  const holding = holdingStatus(view, mode)
  return (
    <Link className="position" to={`/positions/${trade.id}`} aria-label={`${trade.code} ${trade.name} の決済を入力`}>
      <div className="position-top">
        <div>
          <p className="position-name">
            {trade.code} {trade.name}
          </p>
          <p className="caption">{formatShortDateTime(trade.entryAt)}</p>
        </div>
        <SideBadge side={trade.side} />
      </div>
      <dl className="position-grid">
        <div>
          <dt>未決済</dt>
          <dd>
            {formatCount(view.remainingQty)}
            {view.isPartiallyClosed && <span className="caption">/{formatCount(trade.qty)}</span>}株
          </dd>
        </div>
        <div>
          <dt>エントリー</dt>
          <dd>{formatPrice(trade.entryPrice)}円</dd>
        </div>
        <div>
          <dt>予定RR</dt>
          <dd>{formatRatio(view.plannedRR)}</dd>
        </div>
        <div>
          <dt>損切り</dt>
          <dd>{formatPrice(trade.stopPrice)}円</dd>
        </div>
        <div>
          <dt>利確</dt>
          <dd>{trade.targetPrice === null ? '—' : `${formatPrice(trade.targetPrice)}円`}</dd>
        </div>
        <div>
          <dt>残りの予定損失</dt>
          <dd className={view.overLimit ? 'loss' : undefined}>{formatYen(view.remainingRisk)}</dd>
        </div>
      </dl>
      {view.isPartiallyClosed && (
        <p className="caption" style={{ marginTop: 10 }}>
          部分決済{view.exits.length}回・確定済み <Pnl value={view.realizedPnl} />
        </p>
      )}
      <div className="position-foot">
        <span className="muted">
          {holding.days}日目
          {holding.deadline && `・期限 ${formatShortDate(holding.deadline)}`} <HoldingBadge status={holding} />
        </span>
        <span className="position-action">
          決済を入力
          <ChevronRight size={20} aria-hidden />
        </span>
      </div>
    </Link>
  )
}

export function PositionsScreen() {
  const { views, settings } = useAppData()
  const open = views.filter((v) => v.status === 'open')
  const overdue = open.filter((v) => holdingStatus(v, settings.holdingMode).state === 'over').length

  if (open.length === 0) {
    return (
      <EmptyState icon={Layers} title="建玉はありません">
        <p className="body-text">新規入力で登録した取引がここに並びます。</p>
        <Link className="button button-primary" to="/entry">
          新規取引を入力
        </Link>
      </EmptyState>
    )
  }
  return (
    <div className="stack">
      <Card>
        <dl className="stats">
          <Stat label="建玉" note={overdue > 0 ? <span className="loss">期限超過 {overdue}件</span> : undefined}>
            {open.length}件
          </Stat>
          <Stat label="残りの予定損失">{formatYen(sum(open.map((v) => v.remainingRisk)))}</Stat>
        </dl>
      </Card>
      <ul className="stack">
        {open.map((view) => (
          <li className="list" key={view.trade.id}>
            <PositionCard view={view} mode={settings.holdingMode} />
          </li>
        ))}
      </ul>
    </div>
  )
}
