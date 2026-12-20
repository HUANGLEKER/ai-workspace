import type { PageResult } from '@/types'
import request from './request'

export interface PageQuery {
  page?: number
  size?: number
  keyword?: string
}

export interface EvalDataset {
  id: number
  name: string
  datasetType: string
  description: string
  createBy: number
  createTime: number
  updateTime: number
}

export interface EvalCase {
  id: number
  datasetId: number
  input: string
  expectedOutput: string
  referenceAnswer: string
  tags: string
  createTime: number
}

export interface EvalExperiment {
  id: number
  datasetId: number
  targetType: string
  targetId: number
  status: string
  config: string
  summary: string
  createBy: number
  createTime: number
}

export interface EvalResult {
  id: number
  experimentId: number
  caseId: number
  output: string
  metrics: string
  score: number
  errorMsg: string
  latencyMs: number
  tokenUsage: string
  createTime: number
}

export type EvalComparisonOutcome = 'EXPERIMENT' | 'BASELINE' | 'TIE' | 'INCONCLUSIVE'

export interface EvalCompareResult {
  experimentId: number
  baselineExperimentId: number
  experimentSummary: Record<string, unknown>
  baselineSummary: Record<string, unknown>
  scoreDelta: number | null
  latencyDeltaMs: number | null
  tokenDelta: number | null
  betterExperimentId: number | null
  comparisonOutcome: EvalComparisonOutcome
}

export const getEvalDatasets = (params: PageQuery) => {
  return request.get<unknown, PageResult<EvalDataset>>('/eval/dataset/page', { params })
}

export const addEvalDataset = (data: Partial<EvalDataset>) => {
  return request.post<unknown, EvalDataset>('/eval/dataset/add', data)
}

export const getEvalCases = (datasetId: number, params: PageQuery) => {
  return request.get<unknown, PageResult<EvalCase>>('/eval/case/page', {
    params: { ...params, datasetId },
  })
}

export const addEvalCase = (data: Partial<EvalCase>) => {
  return request.post<unknown, EvalCase>('/eval/case/add', data)
}

export const getEvalExperiments = (datasetId?: number, params?: PageQuery) => {
  return request.get<unknown, PageResult<EvalExperiment>>('/eval/experiment/page', {
    params: { ...params, datasetId },
  })
}

export const runEvalExperiment = (data: Partial<EvalExperiment>) => {
  return request.post<unknown, EvalExperiment>('/eval/experiment/run', data)
}

export const getEvalExperimentReport = (id: number) => {
  return request.get<unknown, { experiment: EvalExperiment; results: EvalResult[] }>(
    `/eval/experiment/${id}/report`,
  )
}

export const compareEvalExperiments = (id: number, baselineExperimentId: number) => {
  return request.post<unknown, EvalCompareResult>(`/eval/experiment/${id}/compare`, {
    baselineExperimentId,
  })
}
