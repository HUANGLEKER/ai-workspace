import { describe, expect, it } from 'vitest'
import { createResourceLoader } from '../resourceLoader'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

describe('createResourceLoader', () => {
  it('shows one resource without waiting for another', async () => {
    const agents = deferred<string[]>(), teams = deferred<string[]>()
    const agentLoader = createResourceLoader(() => agents.promise, [])
    const teamLoader = createResourceLoader(() => teams.promise, [])
    const agentRequest = agentLoader.load(), teamRequest = teamLoader.load()
    agents.resolve(['agent'])
    await agentRequest
    expect(agentLoader.data.value).toEqual(['agent'])
    expect(agentLoader.loading.value).toBe(false)
    expect(teamLoader.loading.value).toBe(true)
    teams.resolve(['team'])
    await teamRequest
  })

  it('ignores a stale response that resolves after the latest request', async () => {
    const first = deferred<string[]>(), second = deferred<string[]>()
    let request = 0
    const loader = createResourceLoader(() => (++request === 1 ? first.promise : second.promise), [])
    const oldLoad = loader.load(), newLoad = loader.load()
    second.resolve(['new'])
    await newLoad
    first.resolve(['old'])
    await oldLoad
    expect(loader.data.value).toEqual(['new'])
  })
})
