import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import type { RevisionRecord } from '../data/database.ts'
import { emptyTrash, listTrash, revertTo } from '../data/repository.ts'
import { formatShortDate, formatTimestamp, jstDate } from '../domain/dates.ts'
import { formatCount } from '../domain/numbers.ts'
import { SIDE_LABEL } from '../domain/types.ts'
import type { SnapshotSummary } from '../io/backup.ts'
import { listSnapshots, restoreSnapshot } from '../io/backup.ts'
import { db, environment, useAppData } from '../ui/AppData.tsx'
import { Button, Card, ListLink } from '../ui/components.tsx'
import { ConfirmSheet, showToast } from '../ui/dialogs.tsx'
import { useSubmit } from '../ui/useSubmit.ts'

type Pending = { kind: 'trash'; record: RevisionRecord } | { kind: 'empty' } | { kind: 'snapshot'; snapshot: SnapshotSummary }

const nameOf = ({ before: { trade } }: RevisionRecord) => `${trade.code} ${trade.name}`

export function RecoveryScreen() {
  const { views } = useAppData()
  const trash = useLiveQuery(() => listTrash(db), []) ?? []
  const snapshots = useLiveQuery(() => listSnapshots(db), []) ?? []
  const [pending, setPending] = useState<Pending | null>(null)
  const { busy, error, run, clearError } = useSubmit()

  const ask = (next: Pending) => {
    clearError()
    setPending(next)
  }
  const execute = async () => {
    if (!pending) return
    const done = await run(async () => {
      if (pending.kind === 'trash') await revertTo(db, pending.record.seq)
      else if (pending.kind === 'empty') await emptyTrash(db)
      else await restoreSnapshot(db, environment, pending.snapshot.id)
    })
    if (!done) return
    setPending(null)
    showToast(pending.kind === 'empty' ? 'ゴミ箱を空にしました' : pending.kind === 'trash' ? `元に戻しました：${nameOf(pending.record)}` : '復元ポイントの状態に戻しました')
  }

  return (
    <div className="stack">
      <Card title={`ゴミ箱（${trash.length}件）`}>
        {trash.length === 0 ? (
          <p className="body-text">削除した取引はありません。</p>
        ) : (
          <div className="stack">
            <ul className="list" style={{ boxShadow: 'none' }}>
              {trash.map((record) => (
                <li key={record.seq}>
                  <ListLink
                    onClick={() => ask({ kind: 'trash', record })}
                    title={<span>{nameOf(record)}</span>}
                    detail={`${formatShortDate(jstDate(record.before.trade.entryAt))} ${SIDE_LABEL[record.before.trade.side]} ${formatCount(record.before.trade.qty)}株・${formatTimestamp(record.at)} に削除`}
                    side={<span className="position-action">戻す</span>}
                  />
                </li>
              ))}
            </ul>
            <Button variant="plain-danger" onClick={() => ask({ kind: 'empty' })}>
              ゴミ箱を空にする
            </Button>
          </div>
        )}
      </Card>

      <Card title="復元ポイント">
        <p className="body-text" style={{ marginBottom: 12 }}>
          復元やExcel取り込みの直前に、全データを自動で保存したものです。新しい5件まで残ります。
        </p>
        {snapshots.length === 0 ? (
          <p className="caption">まだありません。</p>
        ) : (
          <ul className="list" style={{ boxShadow: 'none' }}>
            {snapshots.map((snapshot) => (
              <li key={snapshot.id}>
                <ListLink
                  onClick={() => ask({ kind: 'snapshot', snapshot })}
                  title={<span>{formatTimestamp(snapshot.createdAt)}</span>}
                  detail={`${snapshot.reason}・取引${snapshot.trades}件`}
                  side={<span className="position-action">戻す</span>}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>

      {pending && (
        <ConfirmSheet
          title={pending.kind === 'empty' ? 'ゴミ箱を空にしますか？' : pending.kind === 'trash' ? 'この取引を元に戻しますか？' : 'この時点の状態に戻しますか？'}
          confirmLabel={pending.kind === 'empty' ? '完全に削除する' : '元に戻す'}
          danger={pending.kind !== 'trash'}
          busy={busy}
          error={error}
          onConfirm={() => void execute()}
          onCancel={() => setPending(null)}
        >
          {pending.kind === 'empty' && <p className="body-text">{trash.length}件の取引を完全に削除します。この操作は元に戻せません。</p>}
          {pending.kind === 'trash' && (
            <p className="body-text">
              {nameOf(pending.record)} を、決済記録{pending.record.before.exits.length}件と一緒に履歴へ戻します。
            </p>
          )}
          {pending.kind === 'snapshot' && (
            <p className="body-text">
              今の取引{views.length}件を、{formatTimestamp(pending.snapshot.createdAt)} 時点の{pending.snapshot.trades}件に置き換えます。今の状態も新しい復元ポイントとして残ります。
            </p>
          )}
        </ConfirmSheet>
      )}
    </div>
  )
}
