import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addEvalCase,
  addEvalDataset,
  compareEvalExperiments,
  getEvalCases,
  getEvalDatasets,
  getEvalExperimentReport,
  getEvalExperiments,
  runEvalExperiment,
} from '../eval'

const requestMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}))

vi.mock('../request', () => ({
  default: requestMock,
}))

describe('Evaluation API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('封装 Sprint 15 evaluation 资源和 compare 接口路径', () => {
    getEvalDatasets({ page: 1, size: 20, keyword: 'rag' })
    addEvalDataset({ name: 'RAG baseline', datasetType: 'rag' })
    getEvalCases(7, { page: 2, size: 10 })
    addEvalCase({ datasetId: 7, input: '{"question":"q"}' })
    getEvalExperiments(7, { page: 1, size: 10 })
    runEvalExperiment({ datasetId: 7, targetType: 'rag', targetId: 3, config: '{"top_k":4}' })
    getEvalExperimentReport(11)
    compareEvalExperiments(11, 12)

    expect(requestMock.get).toHaveBeenNthCalledWith(1, '/eval/dataset/page', {
      params: { page: 1, size: 20, keyword: 'rag' },
    })
    expect(requestMock.post).toHaveBeenNthCalledWith(1, '/eval/dataset/add', {
      name: 'RAG baseline',
      datasetType: 'rag',
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(2, '/eval/case/page', {
      params: { page: 2, size: 10, datasetId: 7 },
    })
    expect(requestMock.post).toHaveBeenNthCalledWith(2, '/eval/case/add', {
      datasetId: 7,
      input: '{"question":"q"}',
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(3, '/eval/experiment/page', {
      params: { page: 1, size: 10, datasetId: 7 },
    })
    expect(requestMock.post).toHaveBeenNthCalledWith(3, '/eval/experiment/run', {
      datasetId: 7,
      targetType: 'rag',
      targetId: 3,
      config: '{"top_k":4}',
    })
    expect(requestMock.get).toHaveBeenNthCalledWith(4, '/eval/experiment/11/report')
    expect(requestMock.post).toHaveBeenNthCalledWith(4, '/eval/experiment/11/compare', {
      baselineExperimentId: 12,
    })
  })
})
