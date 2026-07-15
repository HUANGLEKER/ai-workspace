import { describe, expect, it } from 'vitest'
import {
  createLatestRequest,
  createMutationGuard,
  parsePluginManifest,
  parseMcpConfig,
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

  it('invalidates outstanding mutation tickets without changing independent-key concurrency', async () => {
    let release!: () => void
    const guard = createMutationGuard()
    let committed = false
    const pending = guard.run('save', async (ticket) => {
      await new Promise<void>((resolve) => { release = resolve })
      if (ticket.isActive()) committed = true
    })
    expect(guard.isActive()).toBe(true)
    expect(await guard.run('delete:2', async (ticket) => ticket.isActive())).toBe(true)
    guard.invalidate()
    expect(guard.isActive()).toBe(false)
    release()
    expect(await pending).toBe(true)
    expect(committed).toBe(false)
    expect(guard.isBusy('save')).toBe(false)
  })

  it('whitelists tool, mcp and webhook mutation DTOs', () => {
    expect(toToolPayload({ id: 1, name: 't', toolType: 'http', endpoint: '/x', config: '{}', enabled: 1, createTime: 'private' })).toEqual({ id: 1, name: 't', description: '', toolType: 'http', endpoint: '/x', config: '{}', enabled: 1 })
    expect(toMcpPayload({ id: 2, name: 'm', transport: 'sse', url: '/sse', command: 'leak', config: '{"headers":{}}', enabled: 1, createTime: 'private' })).toEqual({ id: 2, name: 'm', description: '', transport: 'sse', url: '/sse', command: '', config: '{"headers":{}}', enabled: 1 })
    expect(toWebhookPayload({ name: 'w', path: 'hook', eventType: 'push', secret: 'secret', targetType: 'workflow', targetId: 9, status: 1 })).toEqual({ name: 'w', path: 'hook', eventType: 'push', secret: 'secret', targetType: 'workflow', targetId: 9, status: 1 })
  })

  it('clears transport-inapplicable MCP fields', () => {
    expect(toMcpPayload({ name: 'sse', transport: 'sse', url: '/sse', command: 'npx', config: '{"env":{"TOKEN":"x"}}' })).toMatchObject({ command: '', config: '{}' })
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
    expect(sanitizeWebhookEvent({ payload: '{"ok":1,"note":"Bearer abc.def.ghi"}', errorMsg: 'plain unkeyed token abc.def.ghi' })).toEqual({ payload: '已隐藏', errorMsg: '已隐藏' })
  })

  it('parses MCP config by transport without dropping valid headers', () => {
    expect(parseMcpConfig('sse', '{"headers":{"Authorization":"Bearer {{token}}"},"env":{"BAD":"x"}}')).toBe('{"headers":{"Authorization":"Bearer {{token}}"}}')
    expect(parseMcpConfig('stdio', '{"args":["serve"],"env":{"MODE":"safe"},"headers":{"BAD":"x"}}')).toBe('{"args":["serve"],"env":{"MODE":"safe"}}')
    expect(() => parseMcpConfig('sse', '{bad')).toThrow(/JSON/)
    expect(() => parseMcpConfig('sse', '{"headers":[]}')).toThrow(/headers/)
    expect(() => parseMcpConfig('stdio', '{"args":[1]}')).toThrow(/args/)
  })
})
