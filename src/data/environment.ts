/** 利用環境。test はデータベースごと分離され、本番データに影響しない */
export type Environment = 'production' | 'test'

const STORAGE_KEY = 'mtm:environment'

const DATABASE_NAME: Record<Environment, string> = {
  production: 'margin-trade-manager',
  test: 'margin-trade-manager-test',
}

export const databaseName = (environment: Environment): string => DATABASE_NAME[environment]

export function currentEnvironment(): Environment {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'test' ? 'test' : 'production'
  } catch {
    return 'production'
  }
}

export function selectEnvironment(environment: Environment): void {
  if (environment === 'test') localStorage.setItem(STORAGE_KEY, 'test')
  else localStorage.removeItem(STORAGE_KEY)
}
