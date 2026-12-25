import { useSyncExternalStore } from 'react'

export type ThemeSetting = 'auto' | 'light' | 'dark'

const STORAGE_KEY = 'mtm:theme'
const systemDark = matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

function readSetting(): ThemeSetting {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved === 'light' || saved === 'dark' ? saved : 'auto'
  } catch {
    return 'auto'
  }
}

let setting = readSetting()

function apply() {
  const dark = setting === 'dark' || (setting === 'auto' && systemDark.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

export function watchTheme(): void {
  apply()
  systemDark.addEventListener('change', apply)
}

export function setTheme(next: ThemeSetting): void {
  setting = next
  if (next === 'auto') localStorage.removeItem(STORAGE_KEY)
  else localStorage.setItem(STORAGE_KEY, next)
  apply()
  for (const listener of listeners) listener()
}

export const useTheme = (): ThemeSetting =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => setting,
  )
