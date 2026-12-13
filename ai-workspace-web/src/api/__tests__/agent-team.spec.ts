import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addAgentTeam,
  deleteAgentTeam,
  getAgentRunSteps,
  getAgentTeam,
  importAgentTemplate,
  listAgentTemplates,
  pageAgentTeams,
  runAgentTeam,
  updateAgentTeam,
} from '../agent'

const requestMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../request', () => ({
  default: requestMock,
}))

describe('Agent Team API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('封装 Sprint 12 agent template/team/run step 接口路径', () => {
    listAgentTemplates()
    importAgentTemplate(3)
    pageAgentTeams({ page: 2, size: 10 })
    getAgentTeam(9)
    addAgentTeam({ name: 'Code Team', routingMode: 'supervisor', config: { agents: [1, 2] } })
    updateAgentTeam(9, { name: 'Review Team', routingMode: 'supervisor', config: { agents: [2] } })
    deleteAgentTeam(9)
    runAgentTeam(9, 'review this')
    getAgentRunSteps(88)

    expect(requestMock.get).toHaveBeenNthCalledWith(1, '/agent/template/list')
    expect(requestMock.post).toHaveBeenNthCalledWith(1, '/agent/template/import', { templateId: 3 })
    expect(requestMock.get).toHaveBeenNthCalledWith(2, '/agent/team/page', {
      params: { page: 2, size: 10 },
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(3, '/agent/team/9')
    expect(requestMock.post).toHaveBeenNthCalledWith(2, '/agent/team/add', {
      name: 'Code Team',
      routingMode: 'supervisor',
      config: { agents: [1, 2] },
    })
    expect(requestMock.put).toHaveBeenNthCalledWith(1, '/agent/team/9', {
      name: 'Review Team',
      routingMode: 'supervisor',
      config: { agents: [2] },
    })
    expect(requestMock.delete).toHaveBeenNthCalledWith(1, '/agent/team/9')
    expect(requestMock.post).toHaveBeenNthCalledWith(3, '/agent/team/9/run', {
      input: 'review this',
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(4, '/agent/run/88/steps')
  })
})
