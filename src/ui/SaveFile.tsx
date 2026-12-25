import { Download, Share } from 'lucide-react'
import { useState } from 'react'
import { describeError } from '../data/errors.ts'
import { canShare, downloadFile, shareFile } from '../io/saveFile.ts'
import { Button, Notice, Rows } from './components.tsx'
import { Sheet } from './dialogs.tsx'

export interface PreparedFile {
  file: File
  /** 中身の説明（例: 取引12件・決済10件） */
  summary: string
  /** 保存できたときに呼ぶ */
  onSaved?: () => void
}

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

/** 作成済みのファイルを利用者に保存してもらうシート */
export function SaveFileSheet({ prepared, onClose }: { prepared: PreparedFile; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const { file, summary, onSaved } = prepared
  const sharable = canShare(file)

  const finish = () => {
    onSaved?.()
    onClose()
  }
  const share = async () => {
    try {
      if (await shareFile(file)) finish()
    } catch (reason) {
      setError(`共有メニューを開けませんでした。下の「ダウンロード」をお試しください。${describeError(reason)}`)
    }
  }
  const download = () => {
    downloadFile(file)
    finish()
  }

  return (
    <Sheet
      title="ファイルができました"
      onClose={onClose}
      actions={
        <>
          {sharable && (
            <Button variant="primary" block large onClick={() => void share()}>
              <Share size={20} aria-hidden />
              保存先を選ぶ
            </Button>
          )}
          <Button variant={sharable ? 'secondary' : 'primary'} block large={!sharable} onClick={download}>
            <Download size={20} aria-hidden />
            ダウンロード
          </Button>
          <Button variant="plain" block onClick={onClose}>
            保存せずに閉じる
          </Button>
        </>
      }
    >
      <Rows
        items={[
          ['ファイル名', file.name],
          ['内容', summary],
          ['サイズ', formatSize(file.size)],
        ]}
      />
      {sharable && (
        <p className="body-text">
          次の画面で「“ファイル”に保存」を選んでください。保存先を iCloud Drive にすると、iPhoneが故障しても取り出せます。
        </p>
      )}
      {error && (
        <Notice tone="danger" live>
          {error}
        </Notice>
      )}
    </Sheet>
  )
}
