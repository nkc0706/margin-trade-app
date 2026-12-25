/*
 * ファイルの保存。iPhoneでは共有シートを開き、「“ファイル”に保存」で iCloud Drive などへ保存する。
 * 共有はボタンを押した直後にしか呼べないため、ファイルの作成が終わってから
 * もう一度ボタンを押してもらう2段階の流れにしている（ui/SaveFile.tsx）。
 */

const MIME = {
  json: 'application/json',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const

export const createFile = (name: string, content: string | Uint8Array<ArrayBuffer>, extension: keyof typeof MIME): File =>
  new File([content], `${name}.${extension}`, { type: MIME[extension] })

/** パソコンの共有メニューは保存に向かないため、タッチ端末でだけ使う */
export const canShare = (file: File): boolean =>
  matchMedia('(pointer: coarse)').matches && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })

/** 利用者が共有をやめたら false */
export async function shareFile(file: File): Promise<boolean> {
  try {
    await navigator.share({ files: [file] })
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return false
    throw error
  }
}

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
