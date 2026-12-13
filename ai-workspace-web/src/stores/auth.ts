import { getUserInfo } from '@/api/auth'
import type { UserInfo } from '@/types'
import { create } from 'zustand'
import { bindSession, resetUserScope, sessionToken, userEpoch } from './userScope'

export interface AuthState {
  token: string
  userInfo: UserInfo | null
  sessionChanged: boolean
  isLoggedIn: boolean
  isAdmin: boolean
  setToken: (newToken: string) => void
  setUserInfo: (info: UserInfo) => void
  fetchUserInfo: () => Promise<void>
  refreshUserInfo: () => Promise<void>
  logout: () => void
  /** Re-sync store with localStorage (for tests). */
  _resetForTest: () => void
}

function readStoredToken(): string {
  return typeof localStorage !== 'undefined' ? localStorage.getItem('token') || '' : ''
}

export const useAuthStore = create<AuthState>((set, get) => {
  const initialToken = readStoredToken()

  return {
    token: initialToken,
    userInfo: null,
    sessionChanged: false,
    isLoggedIn: !!initialToken,
    isAdmin: false,

    setToken(newToken: string) {
      if (sessionToken() === null) throw new Error('登录上下文已变更')
      localStorage.setItem('token', newToken)
      set({ token: newToken, isLoggedIn: !!newToken })
    },

    setUserInfo(info: UserInfo) {
      set({ userInfo: info, isAdmin: info.isAdmin ?? false })
    },

    async fetchUserInfo() {
      if (get().userInfo) return
      const epoch = userEpoch()
      const info = await getUserInfo()
      if (epoch === userEpoch()) {
        set({ userInfo: info, isAdmin: info.isAdmin ?? false })
      }
    },

    async refreshUserInfo() {
      const epoch = userEpoch()
      const info = await getUserInfo()
      if (epoch === userEpoch()) {
        set({ userInfo: info, isAdmin: info.isAdmin ?? false })
      }
    },

    logout() {
      if (sessionToken() === null) return
      localStorage.removeItem('token')
      set({ token: '', userInfo: null, isLoggedIn: false, isAdmin: false })
      resetUserScope()
    },

    _resetForTest() {
      const stored = readStoredToken()
      set({
        token: stored,
        userInfo: null,
        sessionChanged: false,
        isLoggedIn: !!stored,
        isAdmin: false,
      })
    },
  }
})

let unbindSession: (() => void) | undefined

export function bindAuthSession() {
  unbindSession?.()
  unbindSession = bindSession((stored) => {
    const state = useAuthStore.getState()
    if (state.sessionChanged) return false
    if (stored === state.token) return true
    // Another tab signed out or switched accounts: invalidate this tab only, never remove the new shared token.
    useAuthStore.setState({
      sessionChanged: true,
      token: '',
      userInfo: null,
      isLoggedIn: false,
      isAdmin: false,
    })
    resetUserScope()
    return false
  })
  return unbindSession
}

if (typeof window !== 'undefined') {
  bindAuthSession()
}
