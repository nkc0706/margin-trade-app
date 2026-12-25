import type { HoldingMode } from '../domain/calendar.ts'
import type { Choice, ChoiceLists } from '../domain/choices.ts'
import { CHOICE_KEYS, DEFAULT_CHOICES } from '../domain/choices.ts'
import { isTimestamp } from '../domain/dates.ts'
import type { ExcursionMode, Timestamp } from '../domain/types.ts'
import type { AppDatabase } from './database.ts'
import { withReconnect } from './errors.ts'

/** 取り込んだ既存Excelの「履歴」の列構成。Excel出力を同じ並びにするために覚えておく */
export interface ExcelTemplate {
  source: string
  columns: { header: string; field: string | null }[]
}

export interface AppSettings {
  /** 1取引の予定損失上限（円） */
  riskLimit: number
  holdingMode: HoldingMode
  /** 決済入力で最後に使った MFE/MAE の入力方法 */
  excursionMode: ExcursionMode
  choices: ChoiceLists
  lastBackupAt: Timestamp | null
  excelTemplate: ExcelTemplate | null
}

export const DEFAULT_SETTINGS: AppSettings = {
  riskLimit: 2300,
  holdingMode: 'business',
  excursionMode: 'price',
  choices: DEFAULT_CHOICES,
  lastBackupAt: null,
  excelTemplate: null,
}

const SETTINGS_KEY = 'app'

function parseChoices(value: unknown): ChoiceLists {
  const raw = (value ?? {}) as Partial<Record<string, unknown>>
  const lists = { ...DEFAULT_CHOICES }
  for (const key of CHOICE_KEYS) {
    const list = raw[key]
    if (!Array.isArray(list)) continue
    const parsed = list
      .filter((c): c is Choice => typeof c === 'object' && c !== null && typeof c.label === 'string' && c.label !== '')
      .map((c) => ({ label: c.label, ok: typeof c.ok === 'boolean' ? c.ok : null }))
    if (parsed.length > 0) lists[key] = parsed
  }
  return lists
}

function parseTemplate(value: unknown): ExcelTemplate | null {
  const raw = value as Partial<ExcelTemplate> | null | undefined
  if (!raw || !Array.isArray(raw.columns) || raw.columns.length === 0) return null
  return {
    source: String(raw.source ?? ''),
    columns: raw.columns.map((c) => ({ header: String(c?.header ?? ''), field: typeof c?.field === 'string' ? c.field : null })),
  }
}

/** 壊れた値や旧版に無かった項目は初期値で補う */
export function parseSettings(value: unknown): AppSettings {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof AppSettings, unknown>>
  const limit = raw.riskLimit
  return {
    riskLimit: typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_SETTINGS.riskLimit,
    holdingMode: raw.holdingMode === 'calendar' ? 'calendar' : 'business',
    excursionMode: raw.excursionMode === 'amount' ? 'amount' : 'price',
    choices: parseChoices(raw.choices),
    lastBackupAt: isTimestamp(raw.lastBackupAt) ? raw.lastBackupAt : null,
    excelTemplate: parseTemplate(raw.excelTemplate),
  }
}

export async function readSettings(db: AppDatabase): Promise<AppSettings> {
  return parseSettings((await db.settings.get(SETTINGS_KEY))?.value)
}

export const updateSettings = (db: AppDatabase, patch: Partial<AppSettings>): Promise<void> =>
  withReconnect(db, () =>
    db.transaction('rw', db.settings, async () => {
      const current = await readSettings(db)
      await db.settings.put({ key: SETTINGS_KEY, value: parseSettings({ ...current, ...patch }) })
    }),
  )
