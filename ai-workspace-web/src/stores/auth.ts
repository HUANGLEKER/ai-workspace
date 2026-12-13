/**
 * 认证状态 Store
 *
 * 持久化 token 到 localStorage，避免刷新后丢失登录态。
 * userInfo（含 roles）在每次进入受保护路由时由路由守卫按需加载，
 * 不在 Store 初始化时主动拉取——因为页面首次加载时路由守卫必然触发。
 */
import { defineStore } from 'pinia'
import { ref, computed, onScopeDispose } from 'vue'
import type { UserInfo } from '@/types'
import { getUserInfo } from '@/api/auth'
import { bindSession, resetUserScope, sessionToken, userEpoch } from './userScope'

export const useAuthStore = defineStore('auth', () => {
  // 初始化时从 localStorage 恢复 token，支持刷新后保持登录
  const token = ref(localStorage.getItem('token') || '')
  const userInfo = ref<UserInfo | null>(null)
  const sessionChanged = ref(false)

  onScopeDispose(bindSession(stored => {
    if (sessionChanged.value) return false
    if (stored === token.value) return true
    // 另一标签页已换号或登出。只清理本页，不能移除新账号的共享凭据。
    sessionChanged.value = true
    token.value = ''
    userInfo.value = null
    resetUserScope()
    return false
  }))

  const isLoggedIn = computed(() => !!token.value)
  // 后端 /auth/info 直接返回 isAdmin 布尔值，无需前端自行判断角色
  const isAdmin = computed(() => userInfo.value?.isAdmin ?? false)

  function setToken(newToken: string) {
    if (sessionToken() === null) throw new Error('登录上下文已变更')
    localStorage.setItem('token', newToken)
    token.value = newToken
  }

  function setUserInfo(info: UserInfo) {
    userInfo.value = info
  }

  // 收敛用户信息拉取逻辑：路由守卫与布局组件统一调用，避免重复实现
  // 已有 userInfo 时直接跳过；token 失效时由 request 拦截器统一处理 401 跳转
  async function fetchUserInfo() {
    if (userInfo.value) return
    const epoch = userEpoch()
    const info = await getUserInfo()
    if (epoch === userEpoch()) userInfo.value = info
  }

  // 强制重拉 /auth/info 覆盖 userInfo（资料/头像保存后调用，让 Header 即时同步）
  async function refreshUserInfo() {
    const epoch = userEpoch()
    const info = await getUserInfo()
    if (epoch === userEpoch()) userInfo.value = info
  }

  function logout() {
    if (sessionToken() === null) return
    localStorage.removeItem('token')
    token.value = ''
    userInfo.value = null
    resetUserScope()
  }

  return { token, userInfo, isLoggedIn, isAdmin, sessionChanged, setToken, setUserInfo, fetchUserInfo, refreshUserInfo, logout }
})
