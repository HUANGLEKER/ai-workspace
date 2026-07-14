import { describe, expect, it } from 'vitest'
import {
  createLatestRequest,
  createMutationGuard,
  parsePluginManifest,
  sanitizeWebhookEvent,
  toMcpPayload,
  toToolPayload,
  toWebhookPayload,
} from '../workspace'

describe('extensions workspace contracts', () => {
  it('only lets the latest resource request commit', async () => {
    let releaseFirst!: (value: string) => void
    const first = new Promise<string>((resolve) => { releaseFirst = resolve })
    const request = createLatestRequest<string>()
    const commits: string[] = []
    const stale = request.run(() => first, (value) => commits.push(value))
    await request.run(async () => 'new', (value) => commits.push(value))
    releaseFirst('old')
    await stale
    expect(commits).toEqual(['new'])
    expect(request.loading.value).toBe(false)
  })

  it('prevents duplicate mutations and keeps failure observable', async () => {
    let release!: () => void
    const guard = createMutationGuard()
    const pending = guard.run('delete:1', () => new Promise<void>((resolve) => { release = resolve }))
    expect(await guard.run('delete:1', async () => undefined)).toBe(false)
    expect(await guard.run('delete:2', async () => undefined)).toBe(true)
    release()
    expect(await pending).toBe(true)
    await expect(guard.run('save', async () => { throw new Error('save failed') })).rejects.toThrow('save failed')
    expect(guard.isBusy('save')).toBe(false)
  })

  it('whitelists tool, mcp and webhook mutation DTOs', () => {
    expect(toToolPayload({ id: 1, name: 't', toolType: 'http', endpoint: '/x', config: '{}', enabled: 1, createTime: 'private' })).toEqual({ id: 1, name: 't', description: '', toolType: 'http', endpoint: '/x', config: '{}', enabled: 1 })
    expect(toMcpPayload({ id: 2, name: 'm', transport: 'sse', url: '/sse', command: 'leak', config: '{"headers":{}}', enabled: 1, createTime: 'private' })).toEqual({ id: 2, name: 'm', description: '', transport: 'sse', url: '/sse', command: '', config: '{"headers":{}}', enabled: 1 })
    expect(toWebhookPayload({ id: 3, name: 'w', path: 'hook', eventType: 'push', secret: 'secret', targetType: 'workflow', targetId: 9, status: 1, createTime: 'private' })).toEqual({ name: 'w', path: 'hook', eventType: 'push', secret: 'secret', targetType: 'workflow', targetId: 9, status: 1 })
  })

  it('clears transport-inapplicable MCP fields', () => {
    expect(toMcpPayload({ name: 'sse', transport: 'sse', url: '/sse', command: 'npx', config: '{"env":{"TOKEN":"x"}}' })).toMatchObject({ command: '', config: '' })
    expect(toMcpPayload({ name: 'stdio', transport: 'stdio', url: '/secret-url', command: 'npx', config: '{"args":[]}' })).toMatchObject({ url: '' })
  })

  it('validates plugin manifest shape, not JSON syntax alone', () => {
    expect(() => parsePluginManifest('{"name":"x","version":"1","tools":[{"name":"t"}]}')).toThrow(/url/)
    expect(() => parsePluginManifest('{"name":"x","version":"1","tools":[{"name":" ","url":"  "}]}')).toThrow()
    expect(() => parsePluginManifest('{"name":"x","version":"1","tools":[{"name":"t","url":"https://x","method":1}]}')).toThrow(/method/)
    expect(() => parsePluginManifest('{"name":"x","version":"1","tools":[{"name":"t","url":"https://x","headers":[]}]}')).toThrow(/headers/)
    expect(() => parsePluginManifest('{"name":"x","version":"1","tools":[{"name":"t","url":"https://x","params":[{"name":1}]}]}')).toThrow(/params/)
    expect(parsePluginManifest('{"name":"x","version":"1","tools":[{"name":"t","url":"https://example.com"}]}').name).toBe('x')
  })

  it('removes webhook secrets recursively before event display', () => {
    expect(sanitizeWebhookEvent({ payload: '{"secret":"x","nested":{"authorization":"Bearer x","ok":1}}', errorMsg: 'failed secret=x' })).toEqual({ payload: '{\n  "nested": {\n    "ok": 1\n  }\n}', errorMsg: '敏感错误信息已隐藏' })
  })
})
