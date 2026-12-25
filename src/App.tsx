import { ChevronLeft, ChartLine, House, Layers, ScrollText, Settings, SquarePen } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { useUpdateReady } from './pwa/serviceWorker.ts'
import { AnalyticsScreen } from './screens/AnalyticsScreen.tsx'
import { ChoicesScreen } from './screens/ChoicesScreen.tsx'
import { DashboardScreen } from './screens/DashboardScreen.tsx'
import { EditTradeScreen, EntryScreen } from './screens/EntryScreen.tsx'
import { EditExitScreen, ExitScreen } from './screens/ExitScreen.tsx'
import { HistoryScreen } from './screens/HistoryScreen.tsx'
import { ImportScreen } from './screens/ImportScreen.tsx'
import { holdingStatus, PositionsScreen } from './screens/PositionsScreen.tsx'
import { RecoveryScreen } from './screens/RecoveryScreen.tsx'
import { RestoreScreen } from './screens/RestoreScreen.tsx'
import { SettingsScreen, UpdateBanner } from './screens/SettingsScreen.tsx'
import { TradeDetailScreen } from './screens/TradeDetailScreen.tsx'
import type { TradeView } from './domain/calc.ts'
import { AppDataProvider, environment, useAppData } from './ui/AppData.tsx'
import { EmptyState, Link } from './ui/components.tsx'
import { Toasts } from './ui/dialogs.tsx'
import { goBack, usePath, useScrollRestoration } from './ui/router.ts'

const TABS = [
  { path: '/', label: 'ホーム', title: 'ダッシュボード', icon: House },
  { path: '/entry', label: '新規入力', title: '新規取引入力', icon: SquarePen },
  { path: '/positions', label: '建玉', title: '建玉管理', icon: Layers },
  { path: '/history', label: '履歴', title: '取引履歴', icon: ScrollText },
  { path: '/analytics', label: '分析', title: '成績分析', icon: ChartLine },
]

const TAB_CONTENT: Record<string, () => ReactNode> = {
  '/': () => <DashboardScreen />,
  '/entry': () => <EntryScreen />,
  '/positions': () => <PositionsScreen />,
  '/history': () => <HistoryScreen />,
  '/analytics': () => <AnalyticsScreen />,
}

const SETTINGS_PAGES: Record<string, { title: string; content: () => ReactNode }> = {
  restore: { title: 'バックアップから復元', content: () => <RestoreScreen /> },
  import: { title: 'Excelの取り込み', content: () => <ImportScreen /> },
  choices: { title: '評価の選択肢', content: () => <ChoicesScreen /> },
  recovery: { title: 'ゴミ箱と復元ポイント', content: () => <RecoveryScreen /> },
}

interface Page {
  title: string
  /** 「戻る」で移る親の画面。省略すると最上位の画面 */
  parent?: string
  content: ReactNode
}

const missing = (parent: string): Page => ({
  title: '見つかりません',
  parent,
  content: (
    <EmptyState icon={ScrollText} title="この取引は見つかりません">
      <p className="body-text">削除されたか、すでに決済が終わっています。</p>
      <Link className="button button-secondary" to="/history">
        取引履歴を見る
      </Link>
    </EmptyState>
  ),
})

function resolvePage(path: string, views: TradeView[]): Page {
  const tab = TABS.find((t) => t.path === path)
  if (tab) return { title: tab.title, content: TAB_CONTENT[path]!() }

  const [section, id = '', action, exitId] = path.split('/').slice(1)
  if (section === 'settings') {
    const page = SETTINGS_PAGES[id]
    return page ? { title: page.title, parent: '/settings', content: page.content() } : { title: '設定', parent: '/', content: <SettingsScreen /> }
  }
  const view = views.find((v) => v.trade.id === id)
  if (section === 'positions') {
    if (!view || view.status === 'closed') return missing('/positions')
    return { title: '決済入力', parent: '/positions', content: <ExitScreen key={id} view={view} /> }
  }
  if (section === 'history') {
    if (!view) return missing('/history')
    const detail = `/history/${id}`
    if (action === 'edit') return { title: '取引の修正', parent: detail, content: <EditTradeScreen key={id} target={view} /> }
    if (action === 'exits') {
      const target = view.exits.find((e) => e.exit.id === exitId)
      return target ? { title: '決済の修正', parent: detail, content: <EditExitScreen key={exitId} view={view} target={target} /> } : missing(detail)
    }
    return { title: '取引の詳細', parent: '/history', content: <TradeDetailScreen key={id} view={view} /> }
  }
  return { title: 'ダッシュボード', content: <DashboardScreen /> }
}

function Navigation({ path, views }: { path: string; views: TradeView[] }) {
  const { settings } = useAppData()
  const open = views.filter((v) => v.status === 'open')
  const overdue = open.some((v) => holdingStatus(v, settings.holdingMode).state === 'over')
  const section = `/${path.split('/')[1] ?? ''}`
  return (
    <nav className="nav" aria-label="メインメニュー">
      <ul className="nav-list">
        {TABS.map(({ path: to, label, icon: Icon }) => (
          <li key={to}>
            <Link className="nav-item" to={to} aria-current={section === to ? 'page' : undefined}>
              <Icon size={24} aria-hidden />
              {label}
              {to === '/positions' && open.length > 0 && (
                <span className="nav-badge" data-alert={overdue ? '' : undefined} aria-label={`${open.length}件${overdue ? '・期限超過あり' : ''}`}>
                  {open.length}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Shell() {
  const { views } = useAppData()
  const path = usePath()
  const updateReady = useUpdateReady()
  const page = resolvePage(path, views)
  const main = useRef<HTMLElement>(null)
  useScrollRestoration(path)
  useEffect(() => {
    document.title = `${page.title} | 信用取引管理`
  }, [page.title])

  return (
    <>
      <header className="header">
        {environment === 'test' && <p className="environment-strip">テストモード（本番データには影響しません）</p>}
        <div className="header-bar">
          {page.parent !== undefined && (
            <button type="button" className="header-button" onClick={() => goBack(page.parent!)}>
              <ChevronLeft size={24} aria-hidden />
              戻る
            </button>
          )}
          <h1 className="header-title">{page.title}</h1>
          {!path.startsWith('/settings') && (
            <Link className="header-button" to="/settings" aria-label="設定">
              <Settings size={24} aria-hidden />
            </Link>
          )}
        </div>
      </header>
      <main className="main" ref={main}>
        {updateReady && (
          <div style={{ marginBottom: 14 }}>
            <UpdateBanner />
          </div>
        )}
        {page.content}
      </main>
      <Navigation path={path} views={views} />
      <Toasts />
    </>
  )
}

export const App = () => (
  <AppDataProvider>
    <Shell />
  </AppDataProvider>
)
