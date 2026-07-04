import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAgent } from '../agent'
import { getMcpServer } from '../mcp'
import { getPrompt } from '../prompt'
import { getTool } from '../tool'
import { getWorkflow } from '../workflow'

const requestMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn()
}))

vi.mock('../request', () => ({
  default: requestMock
}))

describe('资源详情 API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('封装后端已提供的单条资源详情接口', () => {
    getAgent(11)
    getWorkflow(12)
    getPrompt(13)
    getTool(14)
    getMcpServer(15)

    expect(requestMock.get).toHaveBeenNthCalledWith(1, '/agent/11')
    expect(requestMock.get).toHaveBeenNthCalledWith(2, '/workflow/12')
    expect(requestMock.get).toHaveBeenNthCalledWith(3, '/prompt/13')
    expect(requestMock.get).toHaveBeenNthCalledWith(4, '/tool/14')
    expect(requestMock.get).toHaveBeenNthCalledWith(5, '/mcp/15')
  })
})
