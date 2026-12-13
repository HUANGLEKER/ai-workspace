import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addMcpServer, deleteMcpServer, testMcpServer, updateMcpServer } from '../mcp'
import { saveModelPrice } from '../observability'
import { deletePlugin, importPluginManifest } from '../plugin'
import { addTool, deleteTool, updateTool } from '../tool'
import { addWebhookEndpoint, deleteWebhookEndpoint } from '../webhook'

const requestMock = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock('../request', () => ({ default: requestMock }))

describe('lifecycle-owned mutation feedback', () => {
  beforeEach(() => vi.clearAllMocks())

  it('marks every extension and price mutation silent while leaving feedback to the active page', () => {
    const silent = { silent: true }
    addTool({ name: 'tool' })
    updateTool({ id: 1, name: 'tool' })
    deleteTool(1)
    importPluginManifest({ name: 'plugin', version: '1', tools: [{ name: 't', url: '/t' }] })
    deletePlugin(2)
    addMcpServer({ name: 'mcp' })
    updateMcpServer({ id: 3, name: 'mcp' })
    deleteMcpServer(3)
    testMcpServer(3)
    addWebhookEndpoint({
      name: 'hook',
      path: 'hook',
      eventType: 'push',
      secret: 's',
      targetType: 'workflow',
      targetId: 4,
    })
    deleteWebhookEndpoint(4)
    saveModelPrice({
      provider: 'openai',
      modelName: 'gpt',
      inputPricePer1k: 1,
      outputPricePer1k: 2,
      currency: 'USD',
    })

    expect(requestMock.post).toHaveBeenNthCalledWith(1, '/tool/add', { name: 'tool' }, silent)
    expect(requestMock.put).toHaveBeenNthCalledWith(
      1,
      '/tool/update',
      { id: 1, name: 'tool' },
      silent,
    )
    expect(requestMock.delete).toHaveBeenNthCalledWith(1, '/tool/delete/1', silent)
    expect(requestMock.post).toHaveBeenNthCalledWith(
      2,
      '/plugin/import',
      expect.any(Object),
      silent,
    )
    expect(requestMock.delete).toHaveBeenNthCalledWith(2, '/plugin/2', silent)
    expect(requestMock.post).toHaveBeenNthCalledWith(3, '/mcp/add', { name: 'mcp' }, silent)
    expect(requestMock.put).toHaveBeenNthCalledWith(
      2,
      '/mcp/update',
      { id: 3, name: 'mcp' },
      silent,
    )
    expect(requestMock.delete).toHaveBeenNthCalledWith(3, '/mcp/delete/3', silent)
    expect(requestMock.post).toHaveBeenNthCalledWith(4, '/mcp/test/3', undefined, silent)
    expect(requestMock.post).toHaveBeenNthCalledWith(
      5,
      '/webhook/endpoint/add',
      expect.any(Object),
      silent,
    )
    expect(requestMock.delete).toHaveBeenNthCalledWith(4, '/webhook/endpoint/4', silent)
    expect(requestMock.put).toHaveBeenNthCalledWith(
      3,
      '/observability/prices',
      expect.any(Object),
      silent,
    )
  })
})
