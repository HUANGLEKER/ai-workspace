import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAgent } from '../agent'
import { getMcpServer } from '../mcp'
import { getPrompt } from '../prompt'
import { getTool } from '../tool'
import {
  approveWorkflowApproval,
  cancelWorkflowRun,
  getWorkflow,
  getWorkflowRun,
  listWorkflowApprovals,
  listWorkflowRunSteps,
  pageWorkflowRuns,
  rejectWorkflowApproval,
  retryWorkflowRun,
} from '../workflow'

const requestMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../request', () => ({
  default: requestMock,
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

  it('封装 Sprint 13 工作流运行与审批接口', () => {
    pageWorkflowRuns(2, 20)
    getWorkflowRun(21)
    listWorkflowRunSteps(21)
    cancelWorkflowRun(21)
    retryWorkflowRun(21)
    listWorkflowApprovals('PENDING')
    approveWorkflowApproval(31, 'ok')
    rejectWorkflowApproval(32, 'no')

    expect(requestMock.get).toHaveBeenNthCalledWith(1, '/workflow/run/page', {
      params: { page: 2, size: 20 },
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(2, '/workflow/run/21')
    expect(requestMock.get).toHaveBeenNthCalledWith(3, '/workflow/run/21/steps')
    expect(requestMock.post).toHaveBeenNthCalledWith(1, '/workflow/run/21/cancel')
    expect(requestMock.post).toHaveBeenNthCalledWith(2, '/workflow/run/21/retry')
    expect(requestMock.get).toHaveBeenNthCalledWith(4, '/workflow/approval/list', {
      params: { status: 'PENDING' },
    })
    expect(requestMock.post).toHaveBeenNthCalledWith(3, '/workflow/approval/31/approve', {
      comment: 'ok',
    })
    expect(requestMock.post).toHaveBeenNthCalledWith(4, '/workflow/approval/32/reject', {
      comment: 'no',
    })
  })
})
