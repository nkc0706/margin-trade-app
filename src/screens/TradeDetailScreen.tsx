import { useLiveQuery } from 'dexie-react-hooks'
import { Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { deleteExit, deleteTrade, listRevisions, revertTo } from '../data/repository.ts'
import type { ExitView, TradeView } from '../domain/calc.ts'
import { holdingDays } from '../domain/calendar.ts'
import { formatDateTime, formatTimestamp, jstDate } from '../domain/dates.ts'
import { formatCount, formatPrice, formatR, formatYen } from '../domain/numbers.ts'
import { COST_DETAIL_KEYS, ENTRY_LABEL, EXIT_LABEL } from '../domain/validation.ts'
import { db, useAppData } from '../ui/AppData.tsx'
import { Button, Card, Fold, formatRatio, Link, Notice, Pnl, row, Rows, RValue, SideBadge, Stat, TextBlocks } from '../ui/components.tsx'
import { ConfirmSheet, showToast } from '../ui/dialogs.tsx'
import { describeRevisions } from '../ui/revisions.ts'
import { goBack } from '../ui/router.ts'
import { useSubmit } from '../ui/useSubmit.ts'
import { HoldingBadge, holdingStatus } from './PositionsScreen.tsx'

type Pending =
  | { kind: 'delete-trade' }
  | { kind: 'delete-exit'; exit: ExitView; no: number }
  | { kind: 'revert'; seq: number; title: string; exitCount: number }

const signedExcursion = (amount: number | null, r: number | null, sign: 1 | -1) =>
  amount === null ? '—' : `${formatYen(sign * amount, { signed: true })}${r === null ? '' : `（${formatR(r)}）`}`

function ExitDetail({ view, item, no, onDelete }: { view: TradeView; item: ExitView; no: number; onDelete: () => void }) {
  const { exit } = item
  const detail = exit.costDetail
  const input = (value: number | null) => (value === null || exit.excursionMode === 'amount' ? '' : `${formatPrice(value)}円 → `)
  return (
    <Card title={`決済${view.exits.length > 1 || view.isPartiallyClosed ? ` ${no}回目` : ''}`}>
      <Rows
        items={[
          [EXIT_LABEL.exitAt, formatDateTime(exit.exitAt)],
          [EXIT_LABEL.price, `${formatPrice(exit.price)}円`],
          [EXIT_LABEL.qty, `${formatCount(exit.qty)}株`],
          [EXIT_LABEL.cost, formatYen(exit.cost)],
          ...COST_DETAIL_KEYS.map((key) => (detail && detail[key] !== 0 ? ([`　${EXIT_LABEL[key]}`, formatYen(detail[key])] as const) : null)),
          row('実現損益', <Pnl value={item.pnl} />),
          row('実現R', <RValue value={item.r} />),
          ['MFE', `${input(exit.mfe)}${signedExcursion(item.mfeAmount, item.mfeR, 1)}`],
          ['MAE', `${input(exit.mae)}${signedExcursion(item.maeAmount, item.maeR, -1)}`],
          [EXIT_LABEL.outcome, exit.outcome || '—'],
          [EXIT_LABEL.basis, exit.basis || '—'],
          [EXIT_LABEL.retry, exit.retry || '—'],
          [EXIT_LABEL.rule, exit.rule || '—'],
        ]}
      />
      <TextBlocks items={[[EXIT_LABEL.memo, exit.memo]]} />
      <div className="button-row" style={{ marginTop: 14 }}>
        <Link className="button button-secondary" to={`/history/${view.trade.id}/exits/${exit.id}`}>
          <Pencil size={18} aria-hidden />
          修正
        </Link>
        <Button variant="danger-outline" onClick={onDelete}>
          <Trash2 size={18} aria-hidden />
          削除
        </Button>
      </div>
    </Card>
  )
}

export function TradeDetailScreen({ view }: { view: TradeView }) {
  const { settings } = useAppData()
  const { trade } = view
  const revisions = useLiveQuery(() => listRevisions(db, trade.id), [trade.id]) ?? []
  const [pending, setPending] = useState<Pending | null>(null)
  const submission = useSubmit()
  const holding = holdingStatus(view, settings.holdingMode)
  const lastExit = view.exits.at(-1)?.exit.exitAt

  const ask = (next: Pending) => {
    submission.clearError()
    setPending(next)
  }
  const execute = async () => {
    if (!pending) return
    const done = await submission.run(async () => {
      if (pending.kind === 'delete-trade') await deleteTrade(db, trade.id)
      else if (pending.kind === 'delete-exit') await deleteExit(db, pending.exit.exit.id)
      else await revertTo(db, pending.seq)
    })
    if (!done) return
    setPending(null)
    if (pending.kind === 'delete-trade') {
      showToast(`削除しました：${trade.code} ${trade.name}`, { to: '/settings/recovery', label: 'ゴミ箱を開く' })
      goBack('/history')
    } else showToast(pending.kind === 'delete-exit' ? '決済を削除しました' : '以前の内容に戻しました')
  }

  return (
    <div className="stack">
      <Card>
        <div className="position-top">
          <h2 className="position-name">
            {trade.code} {trade.name}
          </h2>
          <SideBadge side={trade.side} />
        </div>
        <p className="muted" style={{ margin: '4px 0 12px' }}>
          {view.status === 'closed' ? '決済済み' : view.isPartiallyClosed ? `一部決済（残り${formatCount(view.remainingQty)}株）` : '建玉中'}{' '}
          {view.status === 'open' && <HoldingBadge status={holding} />}
        </p>
        <dl className="stats">
          <Stat label={view.isPartiallyClosed ? '実現損益（決済分）' : '実現損益'}>
            <Pnl value={view.exits.length > 0 ? view.realizedPnl : null} />
          </Stat>
          <Stat label="実現R">
            <RValue value={view.realizedR} />
          </Stat>
        </dl>
        {view.status === 'open' && (
          <Link className="button button-primary button-block" to={`/positions/${trade.id}`} style={{ marginTop: 12 }}>
            決済を入力
          </Link>
        )}
      </Card>

      <Card title="エントリー">
        <Rows
          items={[
            [ENTRY_LABEL.entryAt, formatDateTime(trade.entryAt)],
            [ENTRY_LABEL.entryPrice, `${formatPrice(trade.entryPrice)}円`],
            [ENTRY_LABEL.stopPrice, `${formatPrice(trade.stopPrice)}円`],
            [ENTRY_LABEL.targetPrice, trade.targetPrice === null ? '—' : `${formatPrice(trade.targetPrice)}円`],
            [ENTRY_LABEL.qty, `${formatCount(trade.qty)}株`],
            ['1株あたりリスク', `${formatPrice(view.riskPerShare)}円`],
            row(
              '予定損失',
              <span className={view.overLimit ? 'loss' : undefined}>
                {formatYen(view.plannedLoss)}
                {view.overLimit && `（上限 ${formatYen(trade.riskLimit)} 超過）`}
              </span>,
            ),
            ['予定RR', formatRatio(view.plannedRR)],
            [ENTRY_LABEL.maxHoldDays, trade.maxHoldDays === null ? '—' : `${trade.maxHoldDays}日`],
            ['保有日数', `${lastExit && view.status === 'closed' ? holdingDays(jstDate(trade.entryAt), jstDate(lastExit), settings.holdingMode) : holding.days}日`],
            [ENTRY_LABEL.confidence, trade.confidence === null ? '—' : `${trade.confidence} / 5`],
          ]}
        />
        {view.riskPerShare === 0 && <Notice tone="warn">損切り価格がエントリー価格と同じため、RRとRは計算できません。</Notice>}
        <TextBlocks
          items={[
            [ENTRY_LABEL.reason, trade.reason],
            [ENTRY_LABEL.expectedMove, trade.expectedMove],
            [ENTRY_LABEL.invalidation, trade.invalidation],
            [ENTRY_LABEL.riskOverReason, trade.riskOverReason],
          ]}
        />
        <Link className="button button-secondary button-block" to={`/history/${trade.id}/edit`} style={{ marginTop: 14 }}>
          <Pencil size={18} aria-hidden />
          取引内容を修正
        </Link>
      </Card>

      {view.exits.map((item, i) => (
        <ExitDetail key={item.exit.id} view={view} item={item} no={i + 1} onDelete={() => ask({ kind: 'delete-exit', exit: item, no: i + 1 })} />
      ))}

      <Card title="記録">
        <Rows
          items={[
            ['登録日時', formatTimestamp(trade.createdAt)],
            ['修正日時', trade.editedAt ? formatTimestamp(trade.editedAt) : '修正なし'],
            trade.importedFrom !== null && ['取り込み元', trade.importedFrom],
            row('取引ID', <span className="caption">{trade.id}</span>),
          ]}
        />
        {revisions.length > 0 && (
          <Fold title={`修正履歴（${revisions.length}件）`}>
            <ul className="stack">
              {describeRevisions(revisions, { trade, exits: view.exits.map((e) => e.exit) }).map(({ seq, title, changes, exitCount }) => (
                <li key={seq}>
                  <strong>{title}</strong>
                  {changes.map((change) => (
                    <p className="caption" key={change}>
                      {change}
                    </p>
                  ))}
                  <Button variant="plain" onClick={() => ask({ kind: 'revert', seq, title, exitCount })}>
                    この変更の前に戻す
                  </Button>
                </li>
              ))}
            </ul>
          </Fold>
        )}
      </Card>

      <Button variant="danger-outline" block onClick={() => ask({ kind: 'delete-trade' })}>
        <Trash2 size={18} aria-hidden />
        この取引を削除
      </Button>

      {pending && (
        <ConfirmSheet
          title={pending.kind === 'delete-trade' ? 'この取引を削除しますか？' : pending.kind === 'delete-exit' ? `決済${pending.no}回目を削除しますか？` : '以前の内容に戻しますか？'}
          confirmLabel={pending.kind === 'revert' ? '戻す' : '削除する'}
          danger={pending.kind !== 'revert'}
          busy={submission.busy}
          error={submission.error}
          onConfirm={() => void execute()}
          onCancel={() => setPending(null)}
        >
          {pending.kind === 'delete-trade' && (
            <>
              <Rows
                items={[
                  ['銘柄', `${trade.code} ${trade.name}`],
                  ['エントリー', formatDateTime(trade.entryAt)],
                  ['決済記録', view.exits.length === 0 ? 'なし' : `${view.exits.length}件（一緒に削除されます）`],
                ]}
              />
              <p className="body-text">削除した取引は、設定の「ゴミ箱と復元ポイント」から元に戻せます。</p>
            </>
          )}
          {pending.kind === 'delete-exit' && (
            <>
              <Rows
                items={[
                  ['決済日時', formatDateTime(pending.exit.exit.exitAt)],
                  ['決済', `${formatPrice(pending.exit.exit.price)}円・${formatCount(pending.exit.exit.qty)}株`],
                  row('実現損益', <Pnl value={pending.exit.pnl} />),
                ]}
              />
              <p className="body-text">{formatCount(pending.exit.exit.qty)}株が未決済に戻ります。修正履歴から元に戻せます。</p>
            </>
          )}
          {pending.kind === 'revert' && (
            <>
              <p className="body-text">「{pending.title}」より前の内容に戻します。今の内容も修正履歴に残ります。</p>
              {pending.exitCount !== view.exits.length && (
                <Notice tone="warn">
                  決済記録も当時の状態に戻るため、{view.exits.length}件から{pending.exitCount}件に変わります。
                </Notice>
              )}
            </>
          )}
        </ConfirmSheet>
      )}
    </div>
  )
}
