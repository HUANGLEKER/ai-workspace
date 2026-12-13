import type { PageResult, TokenUsage } from '@/types'
/**
 * Agent 管理 API
 *
 * Agent 定义按 createBy 用户私有。
 * tools 与 mcpServers 字段在数据库中以 JSON 数组字符串存储，
 * 前端编辑时转为 string[] 操作，提交前再序列化回字符串。
 * runAgent 会将工具规格解析后发送给 FastAPI /agent/run 执行真实的工具调用循环。
 */
import request from './request'
import { streamSSE } from './sse'

export interface Agent {
  id?: number
  name: string
  description?: string
  systemPrompt?: string
  model?: string
  /** 工具中心工具名称列表，JSON 数组字符串，如 '["search","calc"]' */
  tools?: string
  /** MCP 服务器名称列表，JSON 数组字符串 */
  mcpServers?: string
  enabled?: number
  createTime?: string
}

export interface AgentRunResult {
  output: string
  steps: Record<string, unknown>[]
}

export interface AgentTemplate {
  id: number
  name: string
  description?: string
  role: string
  systemPrompt: string
  defaultTools?: string
  visibility: 'system' | 'public' | 'private'
  createBy?: number
}

export interface AgentTeam {
  id?: number
  name: string
  description?: string
  routingMode: string
  config: Record<string, unknown> | string
  createTime?: string
}

export interface AgentRunStep {
  id: number
  runId: number
  agentId?: number
  stepNo: number
  stepType?: string
  input?: string
  output?: string
  status?: string
  latencyMs?: number
  tokenUsage?: string
  errorMsg?: string
}

export interface AgentTeamRunResult {
  status: string
  errorMsg?: string
  runId: number
  output: string
  steps: AgentRunStep[]
}

export const listAgents = () => request.get<unknown, Agent[]>('/agent/list')
export const getAgent = (id: number) => request.get<unknown, Agent>(`/agent/${id}`)
export const addAgent = (data: Agent) => request.post('/agent/add', data)
export const updateAgent = (data: Agent) => request.put('/agent/update', data)
export const deleteAgent = (id: number) => request.delete(`/agent/delete/${id}`)
export const runAgent = (id: number, input: string, useMemory = false) =>
  request.post<unknown, AgentRunResult>(`/agent/${id}/run`, { input, useMemory })
export const listAgentTemplates = () =>
  request.get<unknown, AgentTemplate[]>('/agent/template/list')
export const importAgentTemplate = (templateId: number) =>
  request.post<unknown, Agent>('/agent/template/import', { templateId })
export const pageAgentTeams = (params?: { page?: number; size?: number; keyword?: string }) =>
  request.get<unknown, PageResult<AgentTeam>>('/agent/team/page', { params })
export const getAgentTeam = (id: number) => request.get<unknown, AgentTeam>(`/agent/team/${id}`)
export const addAgentTeam = (data: AgentTeam) => request.post('/agent/team/add', data)
export const updateAgentTeam = (id: number, data: AgentTeam) =>
  request.put(`/agent/team/${id}`, data)
export const deleteAgentTeam = (id: number) => request.delete(`/agent/team/${id}`)
export const runAgentTeam = (id: number, input: string) =>
  request.post<unknown, AgentTeamRunResult>(`/agent/team/${id}/run`, { input })
export const getAgentRunSteps = (runId: number) =>
  request.get<unknown, AgentRunStep[]>(`/agent/run/${runId}/steps`)

/** Agent 流式运行的一步执行轨迹 */
export interface AgentStep {
  type: string
  tool?: string
  args?: unknown
  content?: string
}

/**
 * 流式运行 Agent（P2-5）：逐步接收 think→act 轨迹，复用 streamSSE。
 * onStep 每收到一步轨迹触发，onAnswer 收到最终答案触发。
 */
export function runAgentStream(
  id: number,
  input: string,
  handlers: {
    onStep: (step: AgentStep) => void
    onAnswer: (output: string) => void
    onMemory?: (memories: unknown[]) => void
    onUsage?: (usage: TokenUsage) => void
    onCancel?: () => void
    onDone: () => void
    onError: (err: string) => void
  },
  signal?: AbortSignal,
  useMemory = false,
): Promise<void> {
  let answer: string | undefined
  let invalid = false
  return streamSSE(
    `/api/agent/${id}/run/stream`,
    { input, useMemory },
    {
      signal,
      requireDone: true,
      onCancel: handlers.onCancel ?? (() => handlers.onError('运行已取消')),
      // step/answer/error 帧不是展示文本，统一走 onMeta 分拣
      extract: () => undefined,
      onMeta: (data) => {
        try {
          const frame = JSON.parse(data)
          if (frame.type === 'step') handlers.onStep(frame.step as AgentStep)
          else if (frame.type === 'answer') {
            if (answer !== undefined || typeof frame.output !== 'string' || !frame.output.trim())
              invalid = true
            else answer = frame.output
          } else if (frame.type === 'memory') handlers.onMemory?.(frame.memories ?? [])
          else if (frame.type === 'usage')
            handlers.onUsage?.({
              promptTokens: frame.prompt_tokens ?? null,
              completionTokens: frame.completion_tokens ?? null,
              totalTokens: frame.total_tokens ?? null,
            })
          else if (frame.type === 'error') invalid = true
        } catch {
          invalid = true
        }
      },
      onChunk: () => {},
      onDone: () => {
        if (!answer || invalid) return handlers.onError('Agent 未返回唯一有效答案')
        handlers.onAnswer(answer)
        handlers.onDone()
      },
      onError: handlers.onError,
    },
  )
}
