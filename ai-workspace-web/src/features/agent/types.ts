import type { AgentTeam, AgentTeamRunResult } from '@/api/agent'

export type AgentRunStatus = 'IDLE' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'

export interface AgentFormState {
  name: string
  description: string
  model: string
  systemPrompt: string
}

export interface TeamFormState {
  name: string
  description: string
  routingMode: string
  maxSteps: number
  agentIds: number[]
}

export interface ParsedTeamConfig {
  rawConfig: Record<string, unknown>
  memberEntriesById: Map<number, unknown>
  agents: number[]
  maxSteps: number
  stopCondition: string
}

export const ROUTING_MODE_LABELS: Record<string, string> = {
  supervisor: '主管调度',
  sequential: '顺序协作',
  round_robin: '轮询协作',
}

export function localizeRoutingMode(mode?: string): string {
  if (!mode) return '主管调度'
  return ROUTING_MODE_LABELS[mode] ?? mode
}

export function localizeStepType(type?: string): string {
  switch ((type ?? '').toLowerCase()) {
    case 'think':
    case 'thought':
      return 'Think'
    case 'act':
    case 'action':
    case 'tool':
    case 'tool_call':
      return 'Act'
    case 'observation':
    case 'tool_result':
      return '工具返回'
    case 'answer':
    case 'final':
      return '最终回答'
    default:
      return type || '步骤'
  }
}

export function parseTeamConfig(raw: AgentTeam['config']): ParsedTeamConfig {
  let obj: Record<string, unknown> = {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>
      }
    } catch {
      obj = {}
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw
  }

  const rawAgents = Array.isArray(obj.agents) ? obj.agents : []
  const agents: number[] = []
  const memberEntriesById = new Map<number, unknown>()
  for (const item of rawAgents) {
    if (typeof item === 'number' && Number.isFinite(item) && item > 0) {
      agents.push(item)
    } else if (item && typeof item === 'object' && 'id' in item) {
      const id = Number((item as { id: unknown }).id)
      if (Number.isFinite(id) && id > 0) {
        agents.push(id)
        memberEntriesById.set(id, item)
      }
    }
  }

  const maxSteps =
    typeof obj.max_steps === 'number' && Number.isFinite(obj.max_steps) && obj.max_steps > 0
      ? Math.min(100, Math.max(1, Math.round(obj.max_steps)))
      : 20

  const stopCondition =
    typeof obj.stop_condition === 'string' && obj.stop_condition
      ? obj.stop_condition
      : 'final_answer'

  return { rawConfig: obj, memberEntriesById, agents, maxSteps, stopCondition }
}

/**
 * Agent Team 的 data.status / errorMsg 决定执行结果，禁止将 HTTP 200 一律视为成功。
 */
export function isTeamRunSucceeded(res: AgentTeamRunResult): boolean {
  const normalized = (res.status ?? '').toUpperCase()
  return (normalized === 'SUCCESS' || normalized === 'SUCCEEDED') && !res.errorMsg
}

export function hasVisibleStepOutput(output?: string | null): boolean {
  if (!output) return false
  const trimmed = output.trim()
  return Boolean(trimmed) && trimmed !== 'null' && trimmed !== '{}'
}
