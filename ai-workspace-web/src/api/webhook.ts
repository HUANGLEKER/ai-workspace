import type { PageResult } from '@/types'
import request from './request'

export interface WebhookEndpoint {
  id?: number
  name: string
  path: string
  eventType: string
  targetType: 'workflow' | string
  targetId: number
  status?: number
  createTime?: string
}

export interface WebhookEndpointInput extends Omit<WebhookEndpoint, 'id' | 'createTime'> {
  secret: string
}

export interface WebhookEvent {
  id: number
  endpointId: number
  eventType: string
  payload: string
  status: 'RECEIVED' | 'SUCCESS' | 'FAILED'
  errorMsg?: string
  runId?: number
  createTime?: string
}

export const listWebhookEndpoints = () => request.get<unknown, WebhookEndpoint[]>('/webhook/endpoint/list')
export const addWebhookEndpoint = (data: WebhookEndpointInput) => request.post('/webhook/endpoint/add', data)
export const deleteWebhookEndpoint = (id: number) => request.delete(`/webhook/endpoint/${id}`)
export const getWebhookEvents = (params: { page: number, size: number }) =>
  request.get<unknown, PageResult<WebhookEvent>>('/webhook/event/page', { params })
