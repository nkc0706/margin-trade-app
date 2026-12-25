import { isIos, isStandalone } from '../pwa/device.ts'
import { Notice } from './components.tsx'

/** iPhoneではSafariとホーム画面のアプリで保存場所が別になるため、Safariのまま使い始めないよう案内する */
export function InstallGuide() {
  if (!isIos() || isStandalone()) return null
  return (
    <Notice tone="warn" title="ホーム画面に追加してから使い始めてください">
      <p>
        Safariの共有ボタンから「ホーム画面に追加」を選び、追加されたアイコンから開きます。Safariで入力したデータは、ホーム画面のアプリには引き継がれません。
      </p>
    </Notice>
  )
}
