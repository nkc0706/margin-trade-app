import { ListFilter, ScrollText, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { TradeView } from '../domain/calc.ts'
import { groupBy } from '../domain/calc.ts'
import { formatMonth, formatShortDateTime, jstDate, jstMonth } from '../domain/dates.ts'
import { formatCount, sum } from '../domain/numbers.ts'
import type { Side } from '../domain/types.ts'
import { useAppData } from '../ui/AppData.tsx'
import { Button, Card, EmptyState, ListLink, Pnl, RValue, Segmented, SideBadge, TextField } from '../ui/components.tsx'

export interface HistoryFilter {
  text: string
  dateOf: 'entry' | 'exit'
  from: string
  to: string
  side: Side | 'all'
  status: 'open' | 'closed' | 'all'
}

const NO_FILTER: HistoryFilter = { text: '', dateOf: 'entry', from: '', to: '', side: 'all', status: 'all' }

const searchKey = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s/g, '')

export function filterHistory(views: TradeView[], filter: HistoryFilter): TradeView[] {
  const words = filter.text.split(/[\s　]+/).map(searchKey).filter(Boolean)
  return views.filter((view) => {
    const { trade } = view
    if (filter.side !== 'all' && trade.side !== filter.side) return false
    if (filter.status !== 'all' && view.status !== filter.status) return false
    const target = searchKey(`${trade.code}${trade.name}`)
    if (!words.every((word) => target.includes(word))) return false
    if (filter.from === '' && filter.to === '') return true
    const dates = filter.dateOf === 'entry' ? [trade.entryAt] : view.exits.map((e) => e.exit.exitAt)
    return dates.map(jstDate).some((date) => (filter.from === '' || date >= filter.from) && (filter.to === '' || date <= filter.to))
  })
}

/** 画面を行き来しても検索条件を保つ（アプリを閉じるとリセット） */
let remembered = NO_FILTER

export function HistoryRow({ view }: { view: TradeView }) {
  const { trade } = view
  return (
    <ListLink
      to={`/history/${trade.id}`}
      title={
        <>
          <span>
            {trade.code} {trade.name}
          </span>
          <SideBadge side={trade.side} />
        </>
      }
      detail={
        <>
          {formatShortDateTime(trade.entryAt)}・{formatCount(trade.qty)}株
        </>
      }
      side={
        view.exits.length === 0 ? (
          <span className="badge badge-open">建玉中</span>
        ) : (
          <>
            <strong>
              <Pnl value={view.realizedPnl} />
            </strong>
            <div className="caption">
              {view.isPartiallyClosed ? <span className="badge badge-open">一部決済</span> : <RValue value={view.realizedR} />}
            </div>
          </>
        )
      }
    />
  )
}

const PAGE_SIZE = 100

export function HistoryScreen() {
  const { views } = useAppData()
  const [filter, setFilter] = useState(remembered)
  const [open, setOpen] = useState(filter !== NO_FILTER)
  const [limit, setLimit] = useState(PAGE_SIZE)

  const change = (patch: Partial<HistoryFilter>) => {
    remembered = { ...filter, ...patch }
    setFilter(remembered)
    setLimit(PAGE_SIZE)
  }
  const clear = () => {
    remembered = NO_FILTER
    setFilter(NO_FILTER)
  }

  const found = useMemo(() => filterHistory(views, filter), [views, filter])
  const months = useMemo(() => [...groupBy(found.slice(0, limit), (v) => jstMonth(v.trade.entryAt))], [found, limit])
  const filtering = JSON.stringify(filter) !== JSON.stringify(NO_FILTER)

  if (views.length === 0) {
    return (
      <EmptyState icon={ScrollText} title="取引履歴はまだありません">
        <p className="body-text">登録した取引は、すべてここに残ります。</p>
      </EmptyState>
    )
  }

  return (
    <div className="stack">
      <Card>
        <div className="stack">
          <div className="search">
            <Search size={20} aria-hidden />
            <input
              className="input"
              type="search"
              aria-label="銘柄コード・銘柄名で検索"
              placeholder="銘柄コード・銘柄名"
              autoComplete="off"
              enterKeyHint="search"
              value={filter.text}
              onChange={(event) => change({ text: event.target.value })}
            />
          </div>
          <div className="field-head">
            <button type="button" className="chip-button" aria-expanded={open} onClick={() => setOpen(!open)}>
              <ListFilter size={18} aria-hidden />
              {open ? '条件を閉じる' : '日付・売買・状態で絞り込む'}
            </button>
            {filtering && (
              <button type="button" className="field-action" onClick={clear}>
                条件をクリア
              </button>
            )}
          </div>
          {open && (
            <div className="fields">
              <Segmented
                label="日付の基準"
                compact
                options={[
                  { value: 'entry', label: 'エントリー日' },
                  { value: 'exit', label: '決済日' },
                ]}
                value={filter.dateOf}
                onChange={(dateOf) => dateOf !== '' && change({ dateOf })}
              />
              <div className="fields-2">
                <TextField label="開始日" type="date" value={filter.from} max={filter.to || undefined} onChange={(from) => change({ from })} />
                <TextField label="終了日" type="date" value={filter.to} min={filter.from || undefined} onChange={(to) => change({ to })} />
              </div>
              <Segmented
                label="売買区分"
                compact
                options={[
                  { value: 'all', label: 'すべて' },
                  { value: 'long', label: '買建' },
                  { value: 'short', label: '売建' },
                ]}
                value={filter.side}
                onChange={(side) => side !== '' && change({ side })}
              />
              <Segmented
                label="状態"
                compact
                options={[
                  { value: 'all', label: 'すべて' },
                  { value: 'open', label: '建玉中' },
                  { value: 'closed', label: '決済済み' },
                ]}
                value={filter.status}
                onChange={(status) => status !== '' && change({ status })}
              />
            </div>
          )}
        </div>
      </Card>

      <p className="section-title" aria-live="polite">
        {found.length}件・実現損益 <Pnl value={sum(found.map((v) => v.realizedPnl))} />
      </p>

      {found.length === 0 && (
        <EmptyState icon={Search} title="条件に合う取引がありません">
          <Button onClick={clear}>条件をクリア</Button>
        </EmptyState>
      )}
      {months.map(([month, items]) => (
        <section key={month} aria-label={formatMonth(month)}>
          <h2 className="section-title" style={{ marginBottom: 6 }}>
            {formatMonth(month)}
          </h2>
          <ul className="list">
            {items.map((view) => (
              <li key={view.trade.id}>
                <HistoryRow view={view} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {found.length > limit && (
        <Button block onClick={() => setLimit(limit + PAGE_SIZE)}>
          さらに表示する（残り{found.length - limit}件）
        </Button>
      )}
    </div>
  )
}
