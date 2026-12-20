/** إدارة الوضع الداكن والفاتح */
import { useSyncExternalStore } from 'react'

export type ThemePref = 'dark' | 'light' | 'system'
export type Theme = 'dark' | 'light'

const KEY = 'sahaba:theme'
const META = { dark: '#080B14', light: '#F5F7FB' } as const
const listeners = new Set<() => void>()
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : null

function readPref(): ThemePref {
  try {
    const v = window.localStorage.getItem(KEY)
    if (v === 'dark' || v === 'light' || v === 'system') return v
  } catch {
    /* التخزين غير متاح */
  }
  return 'dark'
}

let pref: ThemePref = typeof window !== 'undefined' ? readPref() : 'dark'

export const resolveTheme = (p: ThemePref): Theme => (p === 'system' ? (media?.matches ? 'light' : 'dark') : p)

function apply() {
  const theme = resolveTheme(pref)
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META[theme])
  listeners.forEach((l) => l())
}

media?.addEventListener('change', () => pref === 'system' && apply())

export function setThemePref(p: ThemePref) {
  pref = p
  try {
    window.localStorage.setItem(KEY, p)
  } catch {
    /* التخزين غير متاح */
  }
  apply()
}

export function toggleTheme() {
  setThemePref(resolveTheme(pref) === 'dark' ? 'light' : 'dark')
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, () => pref, () => 'dark')
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, () => resolveTheme(pref), () => 'dark')
}
