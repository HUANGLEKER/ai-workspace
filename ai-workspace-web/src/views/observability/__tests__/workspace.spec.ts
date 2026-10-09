import { describe, expect, it, vi } from 'vitest'
import { createLatestResource, createMonitorRefresh, localDateKey, localDateRange, toModelPricePayload } from '../workspace'

describe('observability workspace contracts', () => {
  it('keeps independent loading and errors and only commits the latest page', async () => {
    let release!: (value: string) => void
    const old = new Promise<string>((resolve) => { release = resolve })
    const calls = createLatestResource<string>()
    const audit = createLatestResource<string>()
    const committed: string[] = []
    const stale = calls.run(() => old, value => committed.push(value))
    await audit.run(async () => { throw new Error('audit unavailable') }, () => undefined)
    expect(calls.loading.value).toBe(true)
    expect(audit.error.value).toBe('audit unavailable')
    await calls.run(async () => 'page 2', value => committed.push(value))
    release('page 1')
    await stale
    expect(committed).toEqual(['page 2'])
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

  it('prevents monitor refresh overlap and separates health and machine failures', async () => {
    let release!: (value: number) => void
    const machine = new Promise<number>((resolve) => { release = resolve })
    const monitor = createMonitorRefresh<number, string>()
    const first = monitor.refresh(() => machine, async () => { throw new Error('health down') })
    expect(await monitor.refresh(async () => 2, async () => 'up')).toBe(false)
    release(1)
    expect(await first).toBe(true)
    expect(monitor.machine.value).toBe(1)
    expect(monitor.healthError.value).toBe('health down')
    expect(monitor.machineError.value).toBe('')
  })

  it('does not commit monitor results after invalidation', async () => {
    let release!: (value: number) => void
    const pending = new Promise<number>((resolve) => { release = resolve })
    const monitor = createMonitorRefresh<number, string>()
    const run = monitor.refresh(() => pending, async () => 'up')
    monitor.invalidate()
    release(1)
    await run
    expect(monitor.machine.value).toBeNull()
    expect(monitor.health.value).toBeNull()
  })

  it('can retry monitor resources independently', async () => {
    const monitor = createMonitorRefresh<number, string>()
    await monitor.refreshMachine(async () => 7)
    expect(monitor.machine.value).toBe(7)
    expect(monitor.health.value).toBeNull()
    await monitor.refreshHealth(async () => 'up')
    expect(monitor.health.value).toBe('up')
  })

  it('whitelists model price mutations and ignores response-only fields', () => {
    expect(toModelPricePayload({ id: 9, provider: ' OpenAI ', modelName: ' gpt ', inputPricePer1k: 1, outputPricePer1k: 2, currency: ' usd ', apiKey: 'secret' } as never))
      .toEqual({ provider: 'OpenAI', modelName: 'gpt', inputPricePer1k: 1, outputPricePer1k: 2, currency: 'USD' })
  })

  it('formats the local calendar day instead of the UTC day', () => {
    const localMidnight = new Date(2026, 6, 15, 0, 30)
    expect(localDateKey(localMidnight)).toBe('2026-07-15')
  })
})


describe('local date range API boundaries', () => {
  it('sends local midnight and the next midnight as UTC instants', () => {
    expect(localDateRange('2026-10-10', '2026-10-10')).toEqual({
      from: new Date(2026, 9, 10).toISOString(),
      to: new Date(2026, 9, 11).toISOString(),
    })
    expect(localDateRange('', '')).toEqual({ from: '', to: '' })
  })
})
