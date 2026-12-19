/**
 * 工作流管理 API
 *
 * 工作流定义按 createBy 用户私有，definition 字段为 LangGraph 节点/连线的 JSON 字符串。
 * runWorkflow 幂等受理异步运行；通过 REST 快照和 GET SSE 追踪持久化状态。
 */
import request from './request'

import type { WorkflowRunStatus } from './workflow-status'

export { isWorkflowTerminal, type WorkflowRunStatus } from './workflow-status'
export interface WorkflowRunAccepted {
  runId: number
  status: WorkflowRunStatus
  statusUrl: string
  eventsUrl: string
}
export interface WorkflowRunEvent {
  runId: number
  sequence: number
  type: string
  status?: WorkflowRunStatus
  timestamp: string
  data: Record<string, unknown>
}

export interface Workflow {
  id?: number
  name: string
  description?: string
  definition?: string
  model?: string
  enabled?: number
  createTime?: string
}

export interface WorkflowRunResult {
  runId?: number
  result?: {
    status: string
    outputs: Record<string, unknown>
  }
  status?: string
  outputs?: Record<string, unknown>
}

export interface WorkflowRunRecord {
  id: number
  workflowId: number
  userId: number
  status: WorkflowRunStatus
  input?: string
  output?: string
  currentNodeId?: string
  errorMsg?: string
  startTime?: string
  endTime?: string
  createTime?: string
  generation?: number
  dispatchStatus?: string
  errorCode?: string
  wakeAt?: string | null
  startedAt?: string | null
  finishedAt?: string | null
}

export interface WorkflowRunStep {
  id: number
  runId: number
  nodeId: string
  nodeType: string
  status: string
  input?: string
  output?: string
  retryCount?: number
  attempt?: number
  actionKey?: string
  capability?: string
  sideEffectStatus?: string
  errorMsg?: string
  createTime?: string
}

export interface WorkflowApproval {
  id: number
  runId: number
  nodeId: string
  approverId: number
  status: string
  comment?: string
  createTime?: string
}

import type { PageResult } from '@/types'

export type { PageResult }

export const listWorkflows = () => request.get<unknown, Workflow[]>('/workflow/list')
export const getWorkflow = (id: number) => request.get<unknown, Workflow>(`/workflow/${id}`)
export const addWorkflow = (data: Workflow) => request.post('/workflow/add', data)
export const updateWorkflow = (data: Workflow) => request.put('/workflow/update', data)
export const deleteWorkflow = (id: number) => request.delete(`/workflow/delete/${id}`)
export const runWorkflow = (
  id: number,
  input: string,
  useMemory: boolean,
  idempotencyKey: string,
) =>
  request.post<unknown, WorkflowRunAccepted>(
    `/workflow/${id}/run`,
    { input, useMemory },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  )
export const pageWorkflowRuns = (page = 1, size = 10) =>
  request.get<unknown, PageResult<WorkflowRunRecord>>('/workflow/run/page', {
    params: { page, size },
  })
export const getWorkflowRun = (id: number) =>
  request.get<unknown, WorkflowRunRecord>(`/workflow/run/${id}`)
export const listWorkflowRunSteps = (id: number) =>
  request.get<unknown, WorkflowRunStep[]>(`/workflow/run/${id}/steps`)
export const cancelWorkflowRun = (id: number) => request.post(`/workflow/run/${id}/cancel`)
export const retryWorkflowRun = (id: number) =>
  request.post<unknown, WorkflowRunResult>(`/workflow/run/${id}/retry`)
export const listWorkflowApprovals = (status?: string) =>
  request.get<unknown, WorkflowApproval[]>('/workflow/approval/list', {
    params: status ? { status } : undefined,
  })
export const approveWorkflowApproval = (id: number, comment = '') =>
  request.post(`/workflow/approval/${id}/approve`, { comment })
export const rejectWorkflowApproval = (id: number, comment = '') =>
  request.post(`/workflow/approval/${id}/reject`, { comment })
