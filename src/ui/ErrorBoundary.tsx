import type { ErrorInfo, ReactNode } from 'react'
import { Component, useState } from 'react'
import { describeError } from '../data/errors.ts'
import { buildBackup } from '../io/backup.ts'
import { createFile } from '../io/saveFile.ts'
import { db, environment } from './AppData.tsx'
import { Button, Notice } from './components.tsx'
import { exportName, useFileExport } from './fileExport.tsx'

/** 検証を通らない壊れたデータでも、手作業で救出できるようそのまま書き出す */
async function rawDump(): Promise<string> {
  const tables = await Promise.all(db.tables.map(async (table) => [table.name, await table.toArray()] as const))
  return JSON.stringify({ note: '救出用の生データ（通常の復元には使えません）', ...Object.fromEntries(tables) }, null, 1)
}

function Rescue({ error }: { error: unknown }) {
  const { busy, prepare, element } = useFileExport()
  const [raw, setRaw] = useState(false)
  const rescue = () =>
    prepare(async () => {
      try {
        const { json, trades, exits } = await buildBackup(db, environment)
        return { file: createFile(exportName('バックアップ'), json, 'json'), summary: `取引${trades}件・決済${exits}件` }
      } catch {
        setRaw(true)
        return { file: createFile(exportName('救出データ'), await rawDump(), 'json'), summary: '保存されている全データ' }
      }
    })
  return (
    <main className="main">
      <div className="stack">
        <Notice tone="danger" title="画面を表示できませんでした">
          <p>{describeError(error)}</p>
        </Notice>
        <p className="body-text">保存済みの取引データは消えていません。まず開き直し、直らなければデータを書き出してください。</p>
        <Button variant="primary" large block onClick={() => location.reload()}>
          開き直す
        </Button>
        <Button block disabled={busy} onClick={() => void rescue()}>
          データを書き出す
        </Button>
        {raw && <Notice tone="warn">一部のデータが壊れているため、救出用の形式で書き出しました。</Notice>}
        {element}
      </div>
    </main>
  )
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack)
  }

  override render() {
    return this.state.error === null ? this.props.children : <Rescue error={this.state.error} />
  }
}
