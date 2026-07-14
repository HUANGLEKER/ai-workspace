import { ref } from 'vue'
import type { McpServer } from '@/api/mcp'
import type { PluginManifest } from '@/api/plugin'
import type { Tool } from '@/api/tool'
import type { WebhookEndpoint } from '@/api/webhook'

export function createLatestRequest<T>() {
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
        if (current === generation) error.value = cause instanceof Error ? cause.message : '加载失败，请重试'
      } finally {
        if (current === generation) loading.value = false
      }
    },
    invalidate() { generation += 1; loading.value = false },
  }
}

export function createMutationGuard() {
  const busyKeys = new Set<string>()
  return {
    isBusy: (key: string) => busyKeys.has(key),
    async run<T>(key: string, mutation: () => Promise<T>): Promise<boolean> {
      if (busyKeys.has(key)) return false
      busyKeys.add(key)
      try { await mutation(); return true } finally { busyKeys.delete(key) }
    },
  }
}

export function toToolPayload(tool: Tool): Tool {
  return { ...(tool.id == null ? {} : { id: tool.id }), name: tool.name.trim(), description: tool.description ?? '', toolType: tool.toolType ?? 'http', endpoint: tool.toolType === 'builtin' ? '' : (tool.endpoint ?? ''), config: tool.config ?? '', enabled: tool.enabled ?? 1 }
}

export function toMcpPayload(server: McpServer): McpServer {
  const transport = server.transport === 'stdio' ? 'stdio' : 'sse'
  const config = transport === 'sse' && /"env"|"args"/.test(server.config ?? '') ? '' : (server.config ?? '')
  return { ...(server.id == null ? {} : { id: server.id }), name: server.name.trim(), description: server.description ?? '', transport, url: transport === 'sse' ? (server.url ?? '') : '', command: transport === 'stdio' ? (server.command ?? '') : '', config, enabled: server.enabled ?? 1 }
}

export function toWebhookPayload(endpoint: WebhookEndpoint): WebhookEndpoint {
  return { name: endpoint.name.trim(), path: endpoint.path.trim(), eventType: endpoint.eventType.trim(), secret: endpoint.secret, targetType: 'workflow', targetId: endpoint.targetId, status: endpoint.status ?? 1 }
}

export function parsePluginManifest(text: string): PluginManifest {
  let value: unknown
  try { value = JSON.parse(text) } catch { throw new Error('Manifest 必须是合法 JSON') }
  if (!value || typeof value !== 'object') throw new Error('Manifest 必须是对象')
  const manifest = value as Record<string, unknown>
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) throw new Error('Manifest 缺少 name')
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) throw new Error('Manifest 缺少 version')
  if (!Array.isArray(manifest.tools) || manifest.tools.length === 0) throw new Error('Manifest 至少需要一个 tool')
  if (manifest.description != null && typeof manifest.description !== 'string') throw new Error('description 类型错误')
  if (manifest.auth != null) {
    if (!isRecord(manifest.auth)) throw new Error('auth 类型错误')
    if (manifest.auth.type != null && typeof manifest.auth.type !== 'string') throw new Error('auth.type 类型错误')
    if (manifest.auth.fields != null && (!Array.isArray(manifest.auth.fields) || manifest.auth.fields.some(field => typeof field !== 'string'))) throw new Error('auth.fields 类型错误')
  }
  manifest.tools.forEach((rawTool, index) => {
    if (!isRecord(rawTool)) throw new Error(`tools[${index}] 类型错误`)
    if (typeof rawTool.name !== 'string' || !rawTool.name.trim()) throw new Error(`tools[${index}].name 不能为空`)
    if (typeof rawTool.url !== 'string' || !rawTool.url.trim()) throw new Error(`tools[${index}].url 不能为空`)
    if (rawTool.description != null && typeof rawTool.description !== 'string') throw new Error(`tools[${index}].description 类型错误`)
    if (rawTool.method != null && typeof rawTool.method !== 'string') throw new Error(`tools[${index}].method 类型错误`)
    if (rawTool.headers != null && (!isRecord(rawTool.headers) || Object.values(rawTool.headers).some(value => typeof value !== 'string'))) throw new Error(`tools[${index}].headers 类型错误`)
    if (rawTool.body != null && !isRecord(rawTool.body)) throw new Error(`tools[${index}].body 类型错误`)
    if (rawTool.params != null) {
      if (!Array.isArray(rawTool.params)) throw new Error(`tools[${index}].params 类型错误`)
      rawTool.params.forEach((rawParam, paramIndex) => {
        if (!isRecord(rawParam) || typeof rawParam.name !== 'string' || !rawParam.name.trim()) throw new Error(`tools[${index}].params[${paramIndex}].name 类型错误`)
        if (rawParam.type != null && typeof rawParam.type !== 'string') throw new Error(`tools[${index}].params[${paramIndex}].type 类型错误`)
        if (rawParam.required != null && typeof rawParam.required !== 'boolean') throw new Error(`tools[${index}].params[${paramIndex}].required 类型错误`)
        if (rawParam.description != null && typeof rawParam.description !== 'string') throw new Error(`tools[${index}].params[${paramIndex}].description 类型错误`)
      })
    }
  })
  if (manifest.webhooks != null) {
    if (!Array.isArray(manifest.webhooks)) throw new Error('webhooks 类型错误')
    manifest.webhooks.forEach((hook, index) => {
      if (!isRecord(hook) || typeof hook.event !== 'string' || !hook.event.trim() || typeof hook.path !== 'string' || !hook.path.trim()) throw new Error(`webhooks[${index}] 类型错误`)
    })
  }
  return value as PluginManifest
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const SECRET_KEYS = /secret|authorization|token|api[_-]?key|password/i
function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => !SECRET_KEYS.test(key)).map(([key, item]) => [key, stripSecrets(item)]))
}

export function sanitizeWebhookEvent<T extends { payload?: string; errorMsg?: string }>(event: T): T {
  let payload = event.payload
  if (payload) {
    try { payload = JSON.stringify(stripSecrets(JSON.parse(payload)), null, 2) } catch { if (SECRET_KEYS.test(payload)) payload = '敏感载荷已隐藏' }
  }
  return { ...event, payload, errorMsg: event.errorMsg && SECRET_KEYS.test(event.errorMsg) ? '敏感错误信息已隐藏' : event.errorMsg }
}
