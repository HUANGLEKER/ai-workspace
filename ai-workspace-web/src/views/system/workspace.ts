import { ref } from 'vue'
import type { SysUser, ChatModel, UserInfo } from '@/types'
import type { SysJob } from '@/api/job'

const message = (cause: unknown) => cause instanceof Error ? cause.message : '加载失败，请重试'

export function createLatestResource<T>() {
  const loading = ref(false)
  const error = ref('')
  let generation = 0
  return {
    loading,
    error,
    async run(load: () => Promise<T>, commit: (value: T) => void) {
      const current = ++generation
      loading.value = true
      error.value = ''
      try {
        const value = await load()
        if (current === generation) commit(value)
      } catch (cause) {
        if (current === generation) error.value = message(cause)
      } finally {
        if (current === generation) loading.value = false
      }
    },
    invalidate() { generation += 1; loading.value = false },
  }
}

export function createMutationGuard() {
  const busy = new Set<string>()
  let active = true
  let generation = 0
  return {
    isBusy: (key: string) => busy.has(key),
    isActive: () => active,
    async run(key: string, action: () => Promise<unknown>) {
      if (!active || busy.has(key)) return false
      const current = generation
      busy.add(key)
      try { await action(); return active && current === generation } finally { busy.delete(key) }
    },
    invalidate() { active = false; generation += 1; busy.clear() },
  }
}

export function toUserPayload(value: SysUser, updating: boolean): SysUser {
  const payload: SysUser = {
    username: value.username.trim(),
    nickname: value.nickname.trim(),
    email: value.email?.trim() ?? '',
    remark: value.remark?.trim() ?? '',
    status: Number(value.status),
  }
  if (updating && value.id != null) payload.id = value.id
  if (value.password?.trim()) payload.password = value.password
  return payload
}

export function toModelPayload(value: ChatModel, updating: boolean): ChatModel {
  const payload: ChatModel = {
    modelName: value.modelName.trim(),
    provider: value.provider.trim(),
    apiUrl: value.apiUrl?.trim() ?? '',
    enabled: Number(value.enabled),
  }
  if (updating && value.id != null) payload.id = value.id
  if (value.apiKey?.trim()) payload.apiKey = value.apiKey
  return payload
}

export function toJobPayload(value: SysJob, handlers: string[]): SysJob {
  if (!handlers.includes(value.invokeTarget)) throw new Error('请选择后端提供的任务处理器')
  const cronExpression = value.cronExpression.trim()
  if (cronExpression.split(/\s+/).length !== 6) throw new Error('Cron 表达式必须为 6 段')
  return {
    ...(value.id != null ? { id: value.id } : {}),
    jobName: value.jobName.trim(),
    invokeTarget: value.invokeTarget,
    cronExpression,
    jobParams: value.jobParams?.trim() ?? '',
    remark: value.remark?.trim() ?? '',
    status: Number(value.status ?? 1),
  }
}

export function isCurrentUser(user: Pick<SysUser, 'id' | 'username'>, current: (Pick<UserInfo, 'userId' | 'username'> & { id?: number }) | null) {
  if (!current) return false
  const currentId = current.id ?? current.userId
  return user.id != null && currentId != null ? user.id === currentId : user.username === current.username
}
