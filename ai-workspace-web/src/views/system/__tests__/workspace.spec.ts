import { describe, expect, it, vi } from 'vitest'
import {
  createLatestResource,
  createMutationGuard,
  isCurrentUser,
  toJobPayload,
  toModelPayload,
  toUserPayload,
} from '../workspace'

describe('system workspace contracts', () => {
  it('keeps resources independent and only commits the latest request', async () => {
    let release!: (value: string) => void
    const pending = new Promise<string>((resolve) => { release = resolve })
    const users = createLatestResource<string>()
    const models = createLatestResource<string>()
    const commits: string[] = []
    const stale = users.run(() => pending, value => commits.push(value))
    await models.run(async () => { throw new Error('模型加载失败') }, () => undefined)
    await users.run(async () => 'new', value => commits.push(value))
    release('old')
    await stale
    expect(commits).toEqual(['new'])
    expect(models.error.value).toBe('模型加载失败')
    expect(users.error.value).toBe('')
  })

  it('invalidates pending work on unmount', async () => {
    let release!: (value: string) => void
    const pending = new Promise<string>((resolve) => { release = resolve })
    const resource = createLatestResource<string>()
    const commit = vi.fn()
    const run = resource.run(() => pending, commit)
    resource.invalidate()
    release('late')
    await run
    expect(commit).not.toHaveBeenCalled()
    expect(resource.loading.value).toBe(false)
  })

  it('prevents duplicate mutations without hiding failures', async () => {
    let release!: () => void
    const guard = createMutationGuard()
    const first = guard.run('run:1', () => new Promise<void>((resolve) => { release = resolve }))
    expect(await guard.run('run:1', async () => undefined)).toBe(false)
    expect(await guard.run('run:2', async () => undefined)).toBe(true)
    release()
    expect(await first).toBe(true)
    await expect(guard.run('toggle:1', async () => { throw new Error('失败') })).rejects.toThrow('失败')
    expect(guard.isBusy('toggle:1')).toBe(false)
  })

  it('invalidates mutations so an unmounted page cannot commit UI state', async () => {
    let release!: () => void
    const guard = createMutationGuard()
    const pending = guard.run('save', () => new Promise<void>((resolve) => { release = resolve }))
    guard.invalidate()
    release()
    expect(await pending).toBe(false)
    expect(await guard.run('other', async () => undefined)).toBe(false)
    expect(guard.isActive()).toBe(false)
  })

  it('whitelists user mutations and omits an empty update password', () => {
    expect(toUserPayload({ id: 3, username: 'alice', password: '', nickname: 'Alice', email: 'a@x.test', remark: 'r', status: 1, createTime: 'private', avatar: 'private' }, true))
      .toEqual({ id: 3, username: 'alice', nickname: 'Alice', email: 'a@x.test', remark: 'r', status: 1 })
    expect(toUserPayload({ username: ' bob ', password: 'secret1', nickname: ' Bob ', email: '', status: 1 }, false).password).toBe('secret1')
  })

  it('never carries a returned model key and omits an empty update key', () => {
    expect(toModelPayload({ id: 2, modelName: ' gpt ', provider: ' OpenAI ', apiUrl: ' https://api ', apiKey: '', enabled: 1, createTime: 'private' }, true))
      .toEqual({ id: 2, modelName: 'gpt', provider: 'OpenAI', apiUrl: 'https://api', enabled: 1 })
    expect(toModelPayload({ modelName: 'x', provider: 'p', apiKey: 'new-key', enabled: 1 }, false).apiKey).toBe('new-key')
  })

  it('whitelists jobs and validates handler plus six-part cron', () => {
    expect(toJobPayload({ id: 4, jobName: ' sync ', invokeTarget: 'syncJob', cronExpression: '0 0/5 * * * ?', jobParams: 'x', remark: 'r', status: 0, createTime: 'private' }, ['syncJob']))
      .toEqual({ id: 4, jobName: 'sync', invokeTarget: 'syncJob', cronExpression: '0 0/5 * * * ?', jobParams: 'x', remark: 'r', status: 0 })
    expect(() => toJobPayload({ jobName: 'x', invokeTarget: 'missing', cronExpression: '0 * * * * ?', status: 1 }, ['syncJob'])).toThrow(/处理器/)
    expect(() => toJobPayload({ jobName: 'x', invokeTarget: 'syncJob', cronExpression: '* * * * *', status: 1 }, ['syncJob'])).toThrow(/6 段/)
  })

  it('recognizes the current user before dangerous actions', () => {
    expect(isCurrentUser({ id: 7, username: 'admin' }, { userId: 7, username: 'admin' })).toBe(true)
    expect(isCurrentUser({ id: 8, username: 'other' }, { userId: 7, username: 'admin' })).toBe(false)
  })
})
