import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addMemory,
  deleteMemory,
  disableMemory,
  extractMemory,
  getMemory,
  pageMemories,
  searchMemory,
  updateMemory,
} from '../memory'

const requestMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../request', () => ({
  default: requestMock,
}))

describe('Memory Center API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('封装 Sprint 11 memory 资源接口路径', () => {
    pageMemories({ page: 2, size: 20, memoryType: 'preference' })
    getMemory(11)
    addMemory({ memoryType: 'preference', scopeType: 'global', content: '中文回答' })
    updateMemory(11, {
      memoryType: 'project',
      scopeType: 'project',
      content: 'AI Workspace',
      sourceType: 'chat',
      sourceId: 7,
    })
    deleteMemory(11)
    disableMemory(12)
    extractMemory({
      scopeType: 'chat',
      scopeId: 1,
      messages: [{ role: 'user', content: '以后中文回答' }],
    })
    searchMemory({ query: '中文', scopeType: 'chat', scopeId: 1 })

    expect(requestMock.get).toHaveBeenNthCalledWith(1, '/memory/page', {
      params: { page: 2, size: 20, memoryType: 'preference' },
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(2, '/memory/11')
    expect(requestMock.post).toHaveBeenNthCalledWith(
      1,
      '/memory/add',
      { memoryType: 'preference', scopeType: 'global', content: '中文回答' },
      { silent: true },
    )
    expect(requestMock.put).toHaveBeenNthCalledWith(
      1,
      '/memory/11',
      {
        memoryType: 'project',
        scopeType: 'project',
        content: 'AI Workspace',
        sourceType: 'chat',
        sourceId: 7,
      },
      { silent: true },
    )
    expect(requestMock.delete).toHaveBeenNthCalledWith(1, '/memory/11', { silent: true })
    expect(requestMock.post).toHaveBeenNthCalledWith(2, '/memory/12/disable', undefined, {
      silent: true,
    })
    expect(requestMock.post).toHaveBeenNthCalledWith(3, '/memory/extract', {
      scopeType: 'chat',
      scopeId: 1,
      messages: [{ role: 'user', content: '以后中文回答' }],
    })
    expect(requestMock.post).toHaveBeenNthCalledWith(4, '/memory/search', {
      query: '中文',
      scopeType: 'chat',
      scopeId: 1,
    })
  })
})
