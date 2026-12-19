import type { MemoryReference, PageResult } from '@/types'
/**
 * Memory Center API
 *
 * Memory 按 userId 私有，Go 后端负责权限与元数据，FastAPI 负责抽取和语义召回。
 */
import request from './request'

export type { MemoryReference }

export interface MemoryItem {
  id?: number
  userId?: number
  memoryType: string
  scopeType: string
  scopeId?: number
  title?: string
  content: string
  sourceType?: string
  sourceId?: number
  confidence?: number
  status?: number
  createTime?: string
  updateTime?: string
}

export interface MemoryMessage {
  role: string
  content: string
}

export interface MemoryPageParams {
  page?: number
  size?: number
  keyword?: string
  memoryType?: string
  scopeType?: string
  status?: number
}

export interface MemoryCreatePayload {
  memoryType: string
  scopeType: string
  content: string
  title?: string
  scopeId?: number
  confidence?: number
}

export interface MemoryUpdatePayload extends MemoryCreatePayload {
  sourceType?: string
  sourceId?: number
}

export const pageMemories = (params: MemoryPageParams) =>
  request.get<unknown, PageResult<MemoryItem>>('/memory/page', { params })

export const getMemory = (id: number) => request.get<unknown, MemoryItem>(`/memory/${id}`)

export const addMemory = (data: MemoryCreatePayload) =>
  request.post('/memory/add', data, { silent: true } as never)

export const updateMemory = (id: number, data: MemoryUpdatePayload) =>
  request.put(`/memory/${id}`, data, { silent: true } as never)

export const deleteMemory = (id: number) =>
  request.delete(`/memory/${id}`, { silent: true } as never)

export const enableMemory = (id: number) =>
  request.post(`/memory/${id}/enable`, undefined, { silent: true } as never)

export const disableMemory = (id: number) =>
  request.post(`/memory/${id}/disable`, undefined, { silent: true } as never)

export const extractMemory = (data: {
  model?: string
  scopeType: string
  scopeId?: number
  sourceType?: string
  sourceId?: number
  messages: MemoryMessage[]
}) => request.post<unknown, MemoryItem[]>('/memory/extract', data)

export const searchMemory = (data: {
  query: string
  scopeType?: string
  scopeId?: number
  memoryType?: string
  topK?: number
}) => request.post<unknown, MemoryReference[]>('/memory/search', data)
