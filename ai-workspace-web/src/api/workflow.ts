/**
 * 工作流管理 API
 *
 * 工作流定义按 createBy 用户私有，definition 字段为 LangGraph 节点/连线的 JSON 字符串。
 * runWorkflow 传入提示词字符串，后端包装为 inputs.prompt 转发 FastAPI /workflow/run 执行。
 */
import request from './request'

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
  status: string
  input?: string
  output?: string
  currentNodeId?: string
  errorMsg?: string
  startTime?: string
  endTime?: string
  createTime?: string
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

export interface PageResult<T> {
  total: number
  pageNum: number
  pageSize: number
  records: T[]
}

export const listWorkflows = () => request.get<unknown, Workflow[]>('/workflow/list')
export const getWorkflow = (id: number) => request.get<unknown, Workflow>(`/workflow/${id}`)
export const addWorkflow = (data: Workflow) => request.post('/workflow/add', data)
export const updateWorkflow = (data: Workflow) => request.put('/workflow/update', data)
export const deleteWorkflow = (id: number) => request.delete(`/workflow/delete/${id}`)
export const runWorkflow = (id: number, input: string, useMemory = false) =>
  request.post<unknown, WorkflowRunResult>(`/workflow/${id}/run`, { input, useMemory })
export const pageWorkflowRuns = (page = 1, size = 10) =>
  request.get<unknown, PageResult<WorkflowRunRecord>>('/workflow/run/page', { params: { page, size } })
export const getWorkflowRun = (id: number) => request.get<unknown, WorkflowRunRecord>(`/workflow/run/${id}`)
export const listWorkflowRunSteps = (id: number) => request.get<unknown, WorkflowRunStep[]>(`/workflow/run/${id}/steps`)
export const cancelWorkflowRun = (id: number) => request.post(`/workflow/run/${id}/cancel`)
export const retryWorkflowRun = (id: number) => request.post<unknown, WorkflowRunResult>(`/workflow/run/${id}/retry`)
export const listWorkflowApprovals = (status?: string) =>
  request.get<unknown, WorkflowApproval[]>('/workflow/approval/list', { params: status ? { status } : undefined })
export const approveWorkflowApproval = (id: number, comment = '') =>
  request.post(`/workflow/approval/${id}/approve`, { comment })
export const rejectWorkflowApproval = (id: number, comment = '') =>
  request.post(`/workflow/approval/${id}/reject`, { comment })
