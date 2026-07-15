import { ref } from 'vue'
import type { McpServer } from '@/api/mcp'
import type { PluginManifest } from '@/api/plugin'
import type { Tool } from '@/api/tool'
import type { WebhookEndpointInput } from '@/api/webhook'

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
  let active = true
  let generation = 0
  return {
    isBusy: (key: string) => busyKeys.has(key),
    isActive: () => active,
    invalidate() { active = false; generation += 1; busyKeys.clear() },
    async run<T>(key: string, mutation: (ticket: { isActive: () => boolean }) => Promise<T>): Promise<boolean> {
      if (!active || busyKeys.has(key)) return false
      const current = generation
      const ticket = { isActive: () => active && current === generation }
      busyKeys.add(key)
      try { await mutation(ticket); return true } finally { busyKeys.delete(key) }
    },
  }
}

export function toToolPayload(tool: Tool): Tool {
  return { ...(tool.id == null ? {} : { id: tool.id }), name: tool.name.trim(), description: tool.description ?? '', toolType: tool.toolType ?? 'http', endpoint: tool.toolType === 'builtin' ? '' : (tool.endpoint ?? ''), config: tool.config ?? '', enabled: tool.enabled ?? 1 }
}

export function toMcpPayload(server: McpServer): McpServer {
  const transport = server.transport === 'stdio' ? 'stdio' : 'sse'
  const config = parseMcpConfig(transport, server.config ?? '')
  return { ...(server.id == null ? {} : { id: server.id }), name: server.name.trim(), description: server.description ?? '', transport, url: transport === 'sse' ? (server.url ?? '') : '', command: transport === 'stdio' ? (server.command ?? '') : '', config, enabled: server.enabled ?? 1 }
}

export function parseMcpConfig(transport: 'sse' | 'stdio', text: string): string {
  if (!text.trim()) return ''
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new Error('配置必须是合法 JSON') }
  if (!isRecord(raw)) throw new Error('配置必须是 JSON 对象')
  if (transport === 'sse') {
    if (raw.headers == null) return '{}'
    if (!isRecord(raw.headers) || Object.values(raw.headers).some(value => typeof value !== 'string')) throw new Error('SSE headers 必须是字符串键值对象')
    return JSON.stringify({ headers: raw.headers })
  }
  const result: Record<string, unknown> = {}
  if (raw.args != null) {
    if (!Array.isArray(raw.args) || raw.args.some(value => typeof value !== 'string')) throw new Error('stdio args 必须是字符串数组')
    result.args = raw.args
  }
  if (raw.env != null) {
    if (!isRecord(raw.env) || Object.values(raw.env).some(value => typeof value !== 'string')) throw new Error('stdio env 必须是字符串键值对象')
    result.env = raw.env
  }
  return JSON.stringify(result)
}

export function toWebhookPayload(endpoint: WebhookEndpointInput): WebhookEndpointInput {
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

export function sanitizeWebhookEvent<T extends { payload?: string; errorMsg?: string }>(event: T): T {
  return { ...event, payload: event.payload ? '已隐藏' : event.payload, errorMsg: event.errorMsg ? '已隐藏' : event.errorMsg }
}
