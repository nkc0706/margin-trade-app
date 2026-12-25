import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { recoverMirroredDrafts } from './data/drafts.ts'
import { withReconnect } from './data/errors.ts'
import { requestPersistence } from './pwa/device.ts'
import { watchPageLifecycle } from './pwa/lifecycle.ts'
import { startServiceWorker } from './pwa/serviceWorker.ts'
import { db } from './ui/AppData.tsx'
import { ErrorBoundary } from './ui/ErrorBoundary.tsx'
import { watchTheme } from './ui/theme.ts'
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'

watchTheme()
watchPageLifecycle()
void requestPersistence()
// 失敗しても控えは残り、入力画面を開いたときにもう一度復元を試みる
void recoverMirroredDrafts(db).catch(() => undefined)

// iOSは長時間裏に置いたアプリのデータベース接続を切ることがあるため、戻ったときに先回りして確かめる
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void withReconnect(db, () => db.settings.count()).catch(() => undefined)
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

void startServiceWorker()
