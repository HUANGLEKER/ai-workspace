import { toast } from '@/components/ui/toast'
import { localizeRequestError } from '@/locales/zh-CN'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import { sessionCurrent, sessionToken, userEpoch, userSignal } from '@/stores/userScope'
/**
 * Axios 实例封装
 *
 * 统一处理：
 * 1. JWT Bearer Token 注入
 * 2. 业务层响应解包（code=200 时透传 data）
 * 3. 401 先尝试静默刷新（/auth/refresh 轮换 token）并重放原请求，
 *    刷新失败才清除登录态跳转登录页
 * 4. 其他错误统一弹出 toast 提示
 *
 * 注意：后端错误约定为 HTTP 200 + body 内 code（common.Fail），
 * 因此 401 主要出现在成功回调的 res.code 上，而非 HTTP 状态码。
 */
import axios, { type InternalAxiosRequestConfig } from 'axios'
import { refreshSession } from './authSession'

const request = axios.create({
  baseURL: '/api',
  timeout: 30000,
})

// 首次发送和刷新重放都必须属于同一页面身份。
request.interceptors.request.use((config) => {
  const requestConfig = config as RetriableConfig
  requestConfig._userEpoch ??= userEpoch()
  const epoch = requestConfig._userEpoch
  const token = sessionToken()
  if (token === null || epoch !== userEpoch()) throw new Error('登录上下文已变更')
  if (!config.signal) config.signal = userSignal()
  else if (config.signal instanceof AbortSignal)
    config.signal = AbortSignal.any([userSignal(), config.signal])
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

/** 标记已重试过的请求，防止刷新后仍 401 时无限循环；silent 表示由调用方自行处理错误提示 */
interface RetriableConfig extends InternalAxiosRequestConfig {
  _userEpoch?: number
  _retried?: boolean
  silent?: boolean
}

/** 并发 401 共享同一个刷新 Promise，避免同时发出多个 /auth/refresh（旧 token 已被轮换吊销会连环失败） */
const tryRefreshToken = refreshSession

function redirectToLogin() {
  useAuthStore.getState().logout()
  const current = router.state.location
  if (current.pathname !== '/login') {
    void router.navigate({
      to: '/login',
      search: { redirect: current.href },
      replace: true,
    })
  }
}

/** 401 统一处理：先静默刷新重放一次，失败再跳登录 */
async function handleUnauthorized(
  config: RetriableConfig | undefined,
  serverMsg?: string,
): Promise<unknown> {
  if (config?._userEpoch != null && config._userEpoch !== userEpoch())
    return Promise.reject(new Error('登录上下文已变更'))
  // 登录接口自身返回 401（账户或密码错误）：直接把后端消息抛给登录页，不刷新、不跳转
  if (config?.url && /\/auth\/login/.test(config.url)) {
    return Promise.reject(new Error(serverMsg || '账户或密码错误'))
  }
  const epoch = userEpoch()
  const isAuthPath = !!config?.url && /\/auth\/(refresh|logout)/.test(config.url)
  const refreshed = config && !config._retried && !isAuthPath && (await tryRefreshToken())
  if (!sessionCurrent(epoch)) return Promise.reject(new Error('登录上下文已变更'))
  if (config && refreshed) {
    config._retried = true
    return request(config) // 重放：请求拦截器会注入新 token
  }
  redirectToLogin()
  return Promise.reject(new Error('登录已过期'))
}

request.interceptors.response.use(
  (response) => {
    const epoch = (response.config as RetriableConfig)._userEpoch
    if (epoch != null && !sessionCurrent(epoch))
      return Promise.reject(new Error('登录上下文已变更'))
    const res = response.data
    if (res.code === 200) {
      return res.data
    }
    // 后端 401 走 HTTP 200 + body code（common.Unauthorized）
    if (res.code === 401) {
      return handleUnauthorized(response.config as RetriableConfig, res.message)
    }
    const msg = localizeRequestError(res.message || '操作失败')
    if (!(response.config as RetriableConfig).silent) {
      toast.error(msg)
    }
    return Promise.reject(new Error(msg))
  },
  (error) => {
    const epoch = (error.config as RetriableConfig | undefined)?._userEpoch
    if (epoch != null && !sessionCurrent(epoch))
      return Promise.reject(new Error('登录上下文已变更'))
    if (error.response?.status === 401) {
      return handleUnauthorized(error.config as RetriableConfig, error.response?.data?.message)
    }
    const msg = localizeRequestError(
      error.response?.data?.message || error.message || '网络连接失败',
    )
    if (!(error.config as RetriableConfig)?.silent) {
      toast.error(msg)
    }
    return Promise.reject(new Error(msg))
  },
)

export default request
