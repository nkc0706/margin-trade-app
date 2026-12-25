import { useLiveQuery } from 'dexie-react-hooks'
import type { ReactNode } from 'react'
import { createContext, useContext, useMemo } from 'react'
import type { AppDatabase } from '../data/database.ts'
import { createDatabase } from '../data/database.ts'
import type { Environment } from '../data/environment.ts'
import { currentEnvironment, databaseName } from '../data/environment.ts'
import { loadPortfolio } from '../data/repository.ts'
import type { AppSettings } from '../data/settings.ts'
import { readSettings } from '../data/settings.ts'
import type { TradeView } from '../domain/calc.ts'
import { buildTradeViews } from '../domain/calc.ts'

export const environment: Environment = currentEnvironment()
export const db: AppDatabase = createDatabase(databaseName(environment))

interface AppData {
  /** 新しいエントリーが先頭 */
  views: TradeView[]
  settings: AppSettings
}

const AppDataContext = createContext<AppData | null>(null)

/** データベースの変更を監視し、全画面が同じ計算結果を参照するようにする */
export function AppDataProvider({ children }: { children: ReactNode }) {
  const portfolio = useLiveQuery(() => loadPortfolio(db), [])
  const settings = useLiveQuery(() => readSettings(db), [])
  const views = useMemo(() => (portfolio ? buildTradeViews(portfolio.trades, portfolio.exits) : null), [portfolio])
  const value = useMemo(() => (views && settings ? { views, settings } : null), [views, settings])
  if (!value) return <div className="boot">読み込んでいます…</div>
  return <AppDataContext value={value}>{children}</AppDataContext>
}

export function useAppData(): AppData {
  const value = useContext(AppDataContext)
  if (!value) throw new Error('AppDataProvider の外で useAppData が呼ばれました')
  return value
}
