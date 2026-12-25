import { FileSpreadsheet, RefreshCw, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { selectEnvironment } from '../data/environment.ts'
import { addSampleData, clearTestData } from '../data/sample.ts'
import { updateSettings } from '../data/settings.ts'
import { formatTimestamp, todayJst } from '../domain/dates.ts'
import { readNumber } from '../domain/validation.ts'
import { D } from '../domain/numbers.ts'
import { exitsCsv, historyCsv } from '../io/csv.ts'
import { buildWorkbook } from '../io/excelExport.ts'
import { createFile } from '../io/saveFile.ts'
import type { StorageStatus } from '../pwa/device.ts'
import { isStandalone, readStorageStatus } from '../pwa/device.ts'
import { flushPending } from '../pwa/lifecycle.ts'
import type { OfflineStatus } from '../pwa/serviceWorker.ts'
import { applyUpdate, checkForUpdate, readOfflineStatus } from '../pwa/serviceWorker.ts'
import { db, environment, useAppData } from '../ui/AppData.tsx'
import { Button, Card, Fold, ListLink, Notice, NumberField, Rows, Segmented } from '../ui/components.tsx'
import { ConfirmSheet, showToast } from '../ui/dialogs.tsx'
import { exportName, useBackup, useFileExport } from '../ui/fileExport.tsx'
import { setTheme, useTheme } from '../ui/theme.ts'
import { useSubmit } from '../ui/useSubmit.ts'

function RiskSettings() {
  const { settings } = useAppData()
  const [text, setText] = useState(() => D(settings.riskLimit).toFixed())
  const { busy, error, run } = useSubmit()
  const limit = readNumber(text, { required: true, min: 1, max: 100_000_000, decimals: 0, unit: '円' })

  const save = () =>
    run(async () => {
      await updateSettings(db, { riskLimit: limit.value! })
      showToast('損失上限を変更しました')
    })

  return (
    <Card title="リスク管理">
      <div className="fields">
        <NumberField label="1取引の予定損失上限" integer unit="円" value={text} onChange={setText} error={limit.error} hint="変更は、これから登録する取引に適用されます" />
        <Button disabled={busy || limit.value === null || limit.value === settings.riskLimit} onClick={() => void save()}>
          <Save size={18} aria-hidden />
          上限を保存
        </Button>
        <Segmented
          label="保有日数の数え方"
          compact
          hint="エントリー当日を1日目とします。営業日は土日・祝日・年末年始を除きます"
          options={[
            { value: 'business', label: '営業日' },
            { value: 'calendar', label: '暦日' },
          ]}
          value={settings.holdingMode}
          onChange={(holdingMode) => holdingMode !== '' && void run(() => updateSettings(db, { holdingMode }))}
        />
        {error && (
          <Notice tone="danger" live>
            {error}
          </Notice>
        )}
      </div>
    </Card>
  )
}

function BackupSettings() {
  const { settings } = useAppData()
  const backup = useBackup()
  return (
    <Card title="バックアップ">
      <div className="stack">
        <Rows items={[['最後のバックアップ', settings.lastBackupAt ? formatTimestamp(settings.lastBackupAt) : 'まだありません']]} />
        <Button variant="primary" block disabled={backup.busy} onClick={() => void backup.create()}>
          バックアップを作成（JSON）
        </Button>
        {backup.element}
        <ul className="list" style={{ boxShadow: 'none' }}>
          <li>
            <ListLink to="/settings/restore" title="バックアップから復元" detail="統合または置き換え" />
          </li>
          <li>
            <ListLink to="/settings/recovery" title="ゴミ箱と復元ポイント" detail="削除した取引や、復元・取り込み前の状態に戻す" />
          </li>
        </ul>
      </div>
    </Card>
  )
}

function ExportSettings() {
  const { views, settings } = useAppData()
  const { busy, prepare, element } = useFileExport()
  const context = { holdingMode: settings.holdingMode, environment }
  const exits = views.reduce((total, v) => total + v.exits.length, 0)
  const template = settings.excelTemplate
  return (
    <Card title="取引履歴の書き出し">
      <div className="stack">
        <Button
          block
          disabled={busy || views.length === 0}
          onClick={() =>
            void prepare(() => ({
              file: createFile(exportName('履歴'), buildWorkbook(views, settings, environment), 'xlsx'),
              summary: `取引${views.length}件・決済${exits}件・集計・選択肢`,
            }))
          }
        >
          <FileSpreadsheet size={20} aria-hidden />
          Excel（.xlsx）
        </Button>
        <div className="button-row">
          <Button
            disabled={busy || views.length === 0}
            onClick={() => void prepare(() => ({ file: createFile(exportName('履歴'), historyCsv(views, context, template), 'csv'), summary: `取引${views.length}件（1取引1行）` }))}
          >
            CSV（取引）
          </Button>
          <Button
            disabled={busy || exits === 0}
            onClick={() => void prepare(() => ({ file: createFile(exportName('決済明細'), exitsCsv(views, context), 'csv'), summary: `決済${exits}件（1決済1行）` }))}
          >
            CSV（決済）
          </Button>
        </div>
        {element}
        {template && (
          <div className="field-head">
            <span className="caption">「{template.source}」の列の並びで書き出します</span>
            <button type="button" className="field-action" onClick={() => void updateSettings(db, { excelTemplate: null })}>
              標準に戻す
            </button>
          </div>
        )}
        <ul className="list" style={{ boxShadow: 'none' }}>
          <li>
            <ListLink to="/settings/import" title="既存のExcelを取り込む" detail="「履歴」シートの取引を確認しながら追加" />
          </li>
        </ul>
      </div>
    </Card>
  )
}

const formatMegabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

function StorageSettings() {
  const [storage, setStorage] = useState<StorageStatus | null>(null)
  useEffect(() => {
    void readStorageStatus().then(setStorage)
  }, [])
  return (
    <Card title="データの保存場所">
      <div className="stack">
        <Notice tone="warn" title="データはこの端末の中だけにあります">
          <p>次の場合は取引データが消え、元に戻せなくなることがあります。定期的にバックアップを作成し、iCloud Driveなど端末の外にも保存してください。</p>
          <ul>
            <li>・ホーム画面のアプリを削除したとき</li>
            <li>・設定アプリでSafariの履歴とWebサイトデータを消去したとき</li>
            <li>・iPhoneの故障・紛失・初期化</li>
          </ul>
        </Notice>
        <Rows
          items={[
            ['自動削除からの保護', storage?.persisted == null ? '確認できません' : storage.persisted ? '有効' : '未設定'],
            ['使用容量', storage?.usedBytes == null ? '—' : formatMegabytes(storage.usedBytes)],
            ['開き方', isStandalone() ? 'ホーム画面のアプリ' : 'ブラウザ'],
          ]}
        />
      </div>
    </Card>
  )
}

function DisplaySettings() {
  const theme = useTheme()
  return (
    <Card title="表示と選択肢">
      <div className="stack">
        <Segmented
          label="配色"
          compact
          hint="自動は、iPhoneの外観モードに合わせます"
          options={[
            { value: 'auto', label: '自動' },
            { value: 'light', label: 'ライト' },
            { value: 'dark', label: 'ダーク' },
          ]}
          value={theme}
          onChange={(value) => value !== '' && setTheme(value)}
        />
        <ul className="list" style={{ boxShadow: 'none' }}>
          <li>
            <ListLink to="/settings/choices" title="評価の選択肢を編集" detail="予想結果・根拠評価・再試行判断・ルール遵守" />
          </li>
        </ul>
      </div>
    </Card>
  )
}

async function switchEnvironment(next: 'production' | 'test') {
  await flushPending()
  selectEnvironment(next)
  location.hash = '/'
  location.reload()
}

function TestModeSettings() {
  const { busy, error, run } = useSubmit()
  const [clearing, setClearing] = useState(false)
  if (environment === 'production') {
    return (
      <Fold title="テストモード">
        <div className="stack">
          <p className="body-text">本番とは別の保存場所に切り替えて、入力や決済を自由に試せます。本番の取引には影響しません。</p>
          <Button onClick={() => void switchEnvironment('test')}>テストモードに切り替える</Button>
        </div>
      </Fold>
    )
  }
  return (
    <Card title="テストモード">
      <div className="stack">
        <p className="body-text">今はテスト用の保存場所を使っています。ここでの操作は本番の取引に影響しません。</p>
        <Button variant="primary" onClick={() => void switchEnvironment('production')}>
          本番データに戻る
        </Button>
        <div className="button-row">
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await addSampleData(db, environment, todayJst())
                showToast('サンプル取引を追加しました')
              })
            }
          >
            サンプルを追加
          </Button>
          <Button variant="danger-outline" disabled={busy} onClick={() => setClearing(true)}>
            すべて消す
          </Button>
        </div>
        {error && !clearing && <Notice tone="danger">{error}</Notice>}
        {clearing && (
          <ConfirmSheet
            title="テストデータをすべて消しますか？"
            confirmLabel="すべて消す"
            danger
            busy={busy}
            error={error}
            onCancel={() => setClearing(false)}
            onConfirm={() =>
              void run(async () => {
                await clearTestData(db, environment)
                setClearing(false)
              })
            }
          >
            <p className="body-text">テストモードの取引と設定だけを消します。本番データはそのまま残ります。</p>
          </ConfirmSheet>
        )}
      </div>
    </Card>
  )
}

function AppInfo() {
  const [offline, setOffline] = useState<OfflineStatus | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const { busy, run } = useSubmit()
  useEffect(() => {
    void readOfflineStatus().then(setOffline)
  }, [])

  const check = () =>
    run(async () => {
      try {
        setMessage((await checkForUpdate()) ? '新しい版をダウンロードしています。準備ができると画面上部に表示されます。' : '最新の版を使っています。')
      } catch {
        setMessage('確認できませんでした。インターネットに接続しているときにお試しください。')
      }
    })

  return (
    <Card title="アプリ情報">
      <div className="stack">
        <Rows
          items={[
            ['バージョン', `${__APP_VERSION__}${offline?.kind === 'ready' ? `（${offline.buildId.slice(0, 7)}）` : ''}`],
            [
              'オフライン利用',
              offline === null ? '確認中' : offline.kind === 'ready' ? '準備完了' : offline.kind === 'preparing' ? '準備中' : '利用できません',
            ],
          ]}
        />
        <Button disabled={busy} onClick={() => void check()}>
          <RefreshCw size={18} aria-hidden />
          更新を確認
        </Button>
        {message && (
          <p className="caption" role="status">
            {message}
          </p>
        )}
      </div>
    </Card>
  )
}

export function SettingsScreen() {
  return (
    <div className="stack">
      {environment === 'test' && <TestModeSettings />}
      <RiskSettings />
      <BackupSettings />
      <ExportSettings />
      <StorageSettings />
      <DisplaySettings />
      <AppInfo />
      {environment === 'production' && <TestModeSettings />}
    </div>
  )
}

/** 新しい版の準備ができたときに、どの画面でも上部に表示する */
export function UpdateBanner() {
  const { busy, error, run } = useSubmit()
  const [applying, setApplying] = useState(false)
  const update = async () => {
    // 切り替わるとページが読み込み直されるので、成功したら押せないままにしておく
    if (await run(applyUpdate)) setApplying(true)
  }
  return (
    <Notice title="新しい版を利用できます" live>
      <p>入力途中の内容と取引データは、そのまま引き継がれます。</p>
      {error && <p className="field-error">{error}</p>}
      <Button disabled={busy || applying} onClick={() => void update()}>
        {busy || applying ? '更新しています…' : '更新する'}
      </Button>
    </Notice>
  )
}
