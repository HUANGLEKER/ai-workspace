import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deletePlugin, getPlugin, importPluginManifest, listPlugins } from '../plugin'

const requestMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../request', () => ({
  default: requestMock,
}))

describe('Plugin API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('封装 Sprint 16A plugin manifest 接口路径', () => {
    const manifest = {
      name: 'github',
      version: '1.0.0',
      tools: [{ name: 'list_issues', method: 'GET', url: 'https://api.github.com/issues' }],
    }

    listPlugins()
    getPlugin(7)
    importPluginManifest(manifest)
    deletePlugin(7)

    expect(requestMock.get).toHaveBeenNthCalledWith(1, '/plugin/list')
    expect(requestMock.get).toHaveBeenNthCalledWith(2, '/plugin/7')
    expect(requestMock.post).toHaveBeenNthCalledWith(1, '/plugin/import', manifest, {
      silent: true,
    })
    expect(requestMock.delete).toHaveBeenNthCalledWith(1, '/plugin/7', { silent: true })
  })
})
