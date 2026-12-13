import { create } from 'zustand'

export type ThemePreference = 'light' | 'dark' | 'system'

const STORAGE_KEY = 'theme'

function getMediaQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  return window.matchMedia('(prefers-color-scheme: dark)')
}

function computeIsDark(preference: ThemePreference): boolean {
  if (preference === 'dark') return true
  if (preference === 'light') return false
  return getMediaQuery()?.matches ?? false
}

function applyThemeClass(isDark: boolean) {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', isDark)
  }
}

function readInitialPreference(): ThemePreference {
  if (typeof localStorage === 'undefined') return 'system'
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored === 'light' || stored === 'dark' || stored === 'system') return stored
  return 'system'
}

export interface ThemeState {
  preference: ThemePreference
  isDark: boolean
  setPreference: (pref: ThemePreference) => void
  cycle: () => void
  apply: () => void
}

const initialPref = readInitialPreference()
const initialDark = computeIsDark(initialPref)
applyThemeClass(initialDark)

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: initialPref,
  isDark: initialDark,

  apply() {
    const isDark = computeIsDark(get().preference)
    applyThemeClass(isDark)
    set({ isDark })
  },

  setPreference(pref: ThemePreference) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, pref)
    }
    const isDark = computeIsDark(pref)
    applyThemeClass(isDark)
    set({ preference: pref, isDark })
  },

  cycle() {
    const order: ThemePreference[] = ['light', 'dark', 'system']
    const current = get().preference
    const next = order[(order.indexOf(current) + 1) % order.length]
    get().setPreference(next)
  },
}))

const media = getMediaQuery()
if (media && typeof media.addEventListener === 'function') {
  media.addEventListener('change', () => {
    if (useThemeStore.getState().preference === 'system') {
      useThemeStore.getState().apply()
    }
  })
}
