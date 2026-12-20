import type { PageResult } from '@/types'
import request from './request'

export type { PageResult }

export interface LLMCallLog {
  id: number
  userId: number
  requestId?: string
  traceId?: string
  module: string
  modelName: string
  provider?: string
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
  latencyMs: number
  cost: number | null
  currency: string
  status: 'SUCCESS' | 'FAILED' | string
  errorMsg?: string
  createTime: string
}

export interface ModelPrice {
  id: number
  provider: string
  modelName: string
  inputPricePer1k: number
  outputPricePer1k: number
  currency: string
}

export interface AuditLog {
  id: number
  userId?: number
  action: string
  resourceType: string
  resourceId?: number
  ip?: string
  userAgent?: string
  requestId?: string
  detail?: string
  createTime: string
}

export interface ModelPriceInput {
  provider: string
  modelName: string
  inputPricePer1k: number
  outputPricePer1k: number
  currency?: string
}

export interface LLMCallLogQuery {
  page?: number
  size?: number
  module?: string
  modelName?: string
  status?: string
  /** RFC3339 inclusive start; legacy YYYY-MM-DD uses the server calendar. */
  from?: string
  /** RFC3339 exclusive end; legacy YYYY-MM-DD remains inclusive. */
  to?: string
}

export interface AuditLogQuery {
  page?: number
  size?: number
  action?: string
  resourceType?: string
  /** RFC3339 inclusive start; legacy YYYY-MM-DD uses the server calendar. */
  from?: string
  /** RFC3339 exclusive end; legacy YYYY-MM-DD remains inclusive. */
  to?: string
}

export interface CostSummaryQuery {
  /** RFC3339 inclusive start; legacy YYYY-MM-DD uses the server calendar. */
  from?: string
  /** RFC3339 exclusive end; legacy YYYY-MM-DD remains inclusive. */
  to?: string
}

export interface CurrencyCost {
  currency: string
  totalCost: number
}

export interface CostSummaryBucket {
  unknownCalls?: number
  usageUnknownCalls?: number
  priceUnknownCalls?: number
  date?: string
  modelName?: string
  module?: string
  totalCalls: number
  errorCalls: number
  totalTokens: number
  totalCost: number | null
  currency?: string
  mixedCurrency?: boolean
  costsByCurrency?: CurrencyCost[]
  avgLatency: number
  errorRate: number
  successRate: number
}

export interface CostSummary {
  unknownCalls?: number
  usageUnknownCalls?: number
  priceUnknownCalls?: number
  promptTokens?: number
  completionTokens?: number
  failedCalls?: number
  avgLatencyMs?: number
  totalCalls: number
  errorCalls: number
  totalTokens: number
  totalCost: number | null
  currency?: string
  mixedCurrency?: boolean
  costsByCurrency?: CurrencyCost[]
  avgLatency: number
  errorRate: number
  successRate: number
  byDate: CostSummaryBucket[]
  byModel: CostSummaryBucket[]
  byModule: CostSummaryBucket[]
}

export const pageLLMCallLogs = (params: LLMCallLogQuery) =>
  request.get<unknown, PageResult<LLMCallLog>>('/observability/calls/page', { params })

export const getCostSummary = (params: CostSummaryQuery) =>
  request.get<unknown, CostSummary>('/observability/cost/summary', { params })

export const getModelRanking = (params: CostSummaryQuery) =>
  request.get<unknown, CostSummaryBucket[]>('/observability/models/ranking', { params })

export const pageAuditLogs = (params: AuditLogQuery) =>
  request.get<unknown, PageResult<AuditLog>>('/observability/audit/page', { params })

export const listModelPrices = () => request.get<unknown, ModelPrice[]>('/observability/prices')

export const saveModelPrice = (data: ModelPriceInput) =>
  request.put<unknown, ModelPrice>('/observability/prices', data, { silent: true } as never)
