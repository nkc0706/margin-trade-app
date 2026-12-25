import { useState } from 'react'
import { formatDate, formatTimestamp, jstDate } from '../domain/dates.ts'
import type { MergePlan, ParsedBackup, RestoreMode } from '../io/backup.ts'
import { assertRestorable, parseBackup, planMerge, restoreBackup } from '../io/backup.ts'
import { db, environment, useAppData } from '../ui/AppData.tsx'
import { Button, Card, Notice, row, Rows, Segmented } from '../ui/components.tsx'
import { ConfirmSheet, showToast } from '../ui/dialogs.tsx'
import { FilePicker } from '../ui/FilePicker.tsx'
import { navigate } from '../ui/router.ts'
import { useSubmit } from '../ui/useSubmit.ts'

interface Loaded {
  fileName: string
  backup: ParsedBackup
  plan: MergePlan
}

const periodOf = ({ bundles }: ParsedBackup) => {
  const dates = bundles.map((b) => jstDate(b.trade.entryAt)).sort()
  return dates.length === 0 ? '—' : `${formatDate(dates[0]!)} 〜 ${formatDate(dates.at(-1)!)}`
}

export function RestoreScreen() {
  const { views } = useAppData()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [mode, setMode] = useState<RestoreMode>('merge')
  const [confirming, setConfirming] = useState(false)
  const reading = useSubmit()
  const restoring = useSubmit()

  const open = (file: File) => {
    setLoaded(null)
    void reading.run(async () => {
      const backup = await parseBackup(await file.text())
      assertRestorable(backup, environment)
      const current = views.map((v) => ({ trade: v.trade, exits: v.exits.map((e) => e.exit) }))
      setLoaded({ fileName: file.name, backup, plan: planMerge(current, backup.bundles) })
    })
  }

  const restore = async (backup: ParsedBackup) => {
    const done = await restoring.run(async () => {
      const { added, updated, total } = await restoreBackup(db, environment, backup, mode)
      showToast(mode === 'replace' ? `置き換えました（取引${total}件）` : `統合しました（追加${added}件・更新${updated}件）`)
    })
    if (!done) return
    setConfirming(false)
    navigate('/history')
  }

  const exits = loaded?.backup.bundles.reduce((total, b) => total + b.exits.length, 0) ?? 0
  const nothingToMerge = loaded !== null && mode === 'merge' && loaded.plan.add.length + loaded.plan.update.length === 0

  return (
    <div className="stack">
      <Card title="バックアップファイルを選ぶ">
        <div className="stack">
          <p className="body-text">このアプリで作成したJSONファイルを選びます。内容を検査し、確認するまでデータは変わりません。</p>
          <FilePicker accept=".json,application/json" label="ファイルを選択" disabled={reading.busy} onPick={open} />
          {reading.error && (
            <Notice tone="danger" title="復元できないファイルです" live>
              {reading.error}
            </Notice>
          )}
        </div>
      </Card>

      {loaded && (
        <>
          <Card title="ファイルの内容">
            <Notice tone="success">破損や書き換えはありませんでした。</Notice>
            <Rows
              items={[
                ['ファイル名', loaded.fileName],
                ['作成日時', formatTimestamp(loaded.backup.exportedAt)],
                ['取引', `${loaded.backup.bundles.length}件`],
                ['決済', `${exits}件`],
                ['期間', periodOf(loaded.backup)],
              ]}
            />
          </Card>

          <Card title="復元方法">
            <div className="stack">
              <Segmented
                label="復元方法"
                hideLabel
                options={[
                  { value: 'merge', label: '今のデータと統合' },
                  { value: 'replace', label: 'すべて置き換え' },
                ]}
                value={mode}
                onChange={(value) => value !== '' && setMode(value)}
              />
              {mode === 'merge' ? (
                <>
                  <p className="body-text">取引IDで照合し、無い取引だけを追加します。両方にある取引は、最後に更新した方を残します。設定は今のままです。</p>
                  <Rows
                    items={[
                      ['追加する取引', `${loaded.plan.add.length}件`],
                      ['新しい内容に更新', `${loaded.plan.update.length}件`],
                      ['変更なし', `${loaded.plan.same + loaded.plan.keep}件`],
                    ]}
                  />
                </>
              ) : (
                <>
                  <p className="body-text">今の取引と設定を、ファイルの内容に入れ替えます。機種変更のときや、データを丸ごと戻したいときに使います。</p>
                  <Rows
                    items={[
                      row('今の取引', <span className={views.length > 0 ? 'loss' : undefined}>{views.length}件を削除</span>),
                      ['置き換え後', `${loaded.backup.bundles.length}件`],
                    ]}
                  />
                </>
              )}
              {nothingToMerge && <Notice>追加・更新する取引はありません。</Notice>}
              <Button
                variant={mode === 'replace' ? 'danger' : 'primary'}
                large
                block
                disabled={nothingToMerge}
                onClick={() => {
                  restoring.clearError()
                  setConfirming(true)
                }}
              >
                {mode === 'replace' ? '置き換えて復元' : '統合する'}
              </Button>
            </div>
          </Card>
        </>
      )}

      {confirming && loaded && (
        <ConfirmSheet
          title={mode === 'replace' ? '今のデータを置き換えますか？' : 'データを統合しますか？'}
          confirmLabel={mode === 'replace' ? '置き換える' : '統合する'}
          danger={mode === 'replace'}
          busy={restoring.busy}
          error={restoring.error}
          onConfirm={() => void restore(loaded.backup)}
          onCancel={() => setConfirming(false)}
        >
          <p className="body-text">
            {mode === 'replace'
              ? `今ある取引${views.length}件を消し、ファイルの${loaded.backup.bundles.length}件に置き換えます。`
              : `${loaded.plan.add.length}件を追加し、${loaded.plan.update.length}件を更新します。`}
          </p>
          <p className="body-text">直前の状態を「復元ポイント」として自動保存するので、後から元に戻せます。</p>
        </ConfirmSheet>
      )}
    </div>
  )
}
