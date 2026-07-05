import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getCostSummary,
  listModelPrices,
  pageLLMCallLogs
} from '../observability'

const requestMock = vi.hoisted(() => ({
  get: vi.fn()
}))

vi.mock('../request', () => ({
  default: requestMock
}))

describe('Observability API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('封装 Cost / LLM Call Log 基础接口路径', () => {
    pageLLMCallLogs({ page: 2, size: 20, module: 'chat', modelName: 'gpt-test' })
    getCostSummary({ from: '2026-07-01', to: '2026-07-05' })
    listModelPrices()

    expect(requestMock.get).toHaveBeenNthCalledWith(1, '/observability/calls/page', {
      params: { page: 2, size: 20, module: 'chat', modelName: 'gpt-test' }
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(2, '/observability/cost/summary', {
      params: { from: '2026-07-01', to: '2026-07-05' }
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(3, '/observability/prices')
  })
})
