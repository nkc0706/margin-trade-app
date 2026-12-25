import type { ReactNode } from 'react'
import { useState } from 'react'
import { updateSettings } from '../data/settings.ts'
import { nowInput } from '../domain/dates.ts'
import { buildBackup } from '../io/backup.ts'
import { createFile } from '../io/saveFile.ts'
import { db, environment } from './AppData.tsx'
import { Notice } from './components.tsx'
import type { PreparedFile } from './SaveFile.tsx'
import { SaveFileSheet } from './SaveFile.tsx'
import { showToast } from './dialogs.tsx'
import { useSubmit } from './useSubmit.ts'

/** 例: 信用取引バックアップ_2026-12-25_0905 */
export const exportName = (kind: string): string =>
  `${environment === 'test' ? 'テスト_' : ''}信用取引${kind}_${nowInput().replace('T', '_').replace(':', '')}`

export interface FileExport {
  busy: boolean
  /** ファイルを作り、保存用のシートを開く */
  prepare: (build: () => PreparedFile | Promise<PreparedFile>) => Promise<void>
  /** エラー表示と保存シート。画面のどこかに置く */
  element: ReactNode
}

export function useFileExport(): FileExport {
  const [prepared, setPrepared] = useState<PreparedFile | null>(null)
  const { busy, error, run } = useSubmit()
  return {
    busy,
    prepare: async (build) => {
      await run(async () => setPrepared(await build()))
    },
    element: (
      <>
        {error && (
          <Notice tone="danger" title="ファイルを作成できませんでした" live>
            {error}
          </Notice>
        )}
        {prepared && <SaveFileSheet prepared={prepared} onClose={() => setPrepared(null)} />}
      </>
    ),
  }
}

export function useBackup() {
  const { busy, prepare, element } = useFileExport()
  const create = () =>
    prepare(async () => {
      const { json, exportedAt, trades, exits } = await buildBackup(db, environment)
      return {
        file: createFile(exportName('バックアップ'), json, 'json'),
        summary: `取引${trades}件・決済${exits}件と全設定`,
        onSaved: () => {
          showToast('バックアップを保存しました')
          updateSettings(db, { lastBackupAt: exportedAt }).catch(() => undefined)
        },
      }
    })
  return { busy, create, element }
}
