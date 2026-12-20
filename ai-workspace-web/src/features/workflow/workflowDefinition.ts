import type { Edge, Node } from '@xyflow/react'

export type WorkflowNodeKind =
  'start' | 'end' | 'llm' | 'rag' | 'agent' | 'code' | 'condition' | 'approval' | 'http'

export type WorkflowNodeMetaType = WorkflowNodeKind | 'unknown'

export interface WorkflowNodeMeta {
  type: WorkflowNodeMetaType
  label: string
  defaultTitle: string
  accentClass: string
  badgeVariant: 'default' | 'secondary' | 'info' | 'warning' | 'success'
}

export const WORKFLOW_NODE_META: Record<WorkflowNodeKind, WorkflowNodeMeta> = {
  start: {
    type: 'start',
    label: '开始',
    defaultTitle: '开始',
    accentClass: 'bg-ink-muted',
    badgeVariant: 'secondary',
  },
  end: {
    type: 'end',
    label: '结束',
    defaultTitle: '结束',
    accentClass: 'bg-ink-muted',
    badgeVariant: 'secondary',
  },
  llm: {
    type: 'llm',
    label: 'LLM',
    defaultTitle: 'LLM 节点',
    accentClass: 'bg-primary',
    badgeVariant: 'default',
  },
  rag: {
    type: 'rag',
    label: 'RAG',
    defaultTitle: 'RAG 节点',
    accentClass: 'bg-info',
    badgeVariant: 'info',
  },
  agent: {
    type: 'agent',
    label: 'Agent',
    defaultTitle: 'Agent 节点',
    accentClass: 'bg-primary-text',
    badgeVariant: 'default',
  },
  code: {
    type: 'code',
    label: 'AST 表达式',
    defaultTitle: 'AST 表达式 节点',
    accentClass: 'bg-ink-secondary',
    badgeVariant: 'secondary',
  },
  condition: {
    type: 'condition',
    label: '条件',
    defaultTitle: '条件 节点',
    accentClass: 'bg-warning',
    badgeVariant: 'warning',
  },
  approval: {
    type: 'approval',
    label: '审批',
    defaultTitle: '审批 节点',
    accentClass: 'bg-warning',
    badgeVariant: 'warning',
  },
  http: {
    type: 'http',
    label: 'HTTP',
    defaultTitle: 'HTTP 节点',
    accentClass: 'bg-success',
    badgeVariant: 'success',
  },
}

export const WORKFLOW_PALETTE: Array<{ type: WorkflowNodeKind; label: string }> = [
  { type: 'llm', label: 'LLM' },
  { type: 'rag', label: 'RAG' },
  { type: 'agent', label: 'Agent' },
  { type: 'code', label: 'AST 表达式' },
  { type: 'condition', label: '条件' },
  { type: 'approval', label: '审批' },
  { type: 'http', label: 'HTTP' },
]

export function normalizeWorkflowNodeType(rawType: unknown): string {
  if (rawType == null) return ''
  return String(rawType).trim().toLowerCase()
}

export function getWorkflowNodeMeta(rawType: unknown): WorkflowNodeMeta {
  const raw = rawType == null ? '' : String(rawType).trim()
  const key = raw.toLowerCase()
  if (Object.hasOwn(WORKFLOW_NODE_META, key)) {
    return WORKFLOW_NODE_META[key as WorkflowNodeKind]
  }
  return {
    type: 'unknown',
    label: raw || '未知',
    defaultTitle: raw || '节点',
    accentClass: 'bg-ink-muted',
    badgeVariant: 'secondary',
  }
}

interface RawWorkflowEdge {
  id?: string
  source: string
  target: string
  sourceHandle?: string
  targetHandle?: string
  label?: string
  branch?: string | number | boolean
  condition?: string | number | boolean
  case?: string | number | boolean
  data?: Record<string, unknown>
}

interface RawWorkflowDef {
  nodes?: {
    id: string
    type?: string
    data?: Record<string, unknown>
    position?: { x: number; y: number }
  }[]
  edges?: RawWorkflowEdge[]
}

export const WORKFLOW_RF_NODE_TYPE = 'workflowNode'

function rawBranchValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  return String(value).trim().toLowerCase()
}

export function extractEdgeBranch(edge: RawWorkflowEdge): string {
  const data = edge.data ?? {}
  const candidates: unknown[] = [
    edge.branch,
    edge.condition,
    edge.case,
    data.branch,
    data.condition,
    data.case,
    edge.sourceHandle,
    edge.label,
  ]
  for (const raw of candidates) {
    const text = rawBranchValue(raw)
    if (text) return text
  }
  return ''
}

export function normalizeConditionBranch(raw: string): string {
  const key = raw.trim().toLowerCase()
  if (key === 'else' || key === '*') return 'default'
  if (key === 'yes' || key === '1') return 'true'
  if (key === 'no' || key === '0') return 'false'
  return key
}

export function formatConditionBranchLabel(branch: string): string {
  if (branch === 'true') return '是 (true)'
  if (branch === 'false') return '否 (false)'
  if (branch === 'default') return '默认 (default)'
  return branch
}

export function parseWorkflowDefinition(def?: string): {
  nodes: Node[]
  edges: Edge[]
  parseError?: string
} {
  if (!def) {
    return {
      nodes: [
        {
          id: 'start',
          type: WORKFLOW_RF_NODE_TYPE,
          position: { x: 80, y: 140 },
          data: { label: '开始', nodeType: 'start' },
        },
        {
          id: 'llm-1',
          type: WORKFLOW_RF_NODE_TYPE,
          position: { x: 340, y: 140 },
          data: { label: 'LLM 节点', nodeType: 'llm', prompt: '', model: '', maxRetries: 0 },
        },
      ],
      edges: [{ id: 'e-start-llm-1', source: 'start', target: 'llm-1' }],
    }
  }
  try {
    const parsed = JSON.parse(def) as RawWorkflowDef
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        nodes: [],
        edges: [],
        parseError: '工作流定义格式无效（必须是 JSON 对象），已阻止覆盖保存',
      }
    }
    const nodeTypeMap = new Map<string, string>()
    const nodes: Node[] = (parsed.nodes ?? []).map((n, idx) => {
      const resolvedType =
        n.type && n.type !== WORKFLOW_RF_NODE_TYPE ? n.type : String(n.data?.nodeType ?? 'llm')
      nodeTypeMap.set(n.id, normalizeWorkflowNodeType(resolvedType))
      return {
        id: n.id,
        type: WORKFLOW_RF_NODE_TYPE,
        position: n.position ?? { x: 100 + idx * 240, y: 140 },
        data: {
          ...(n.data ?? {}),
          label: String(n.data?.label ?? getWorkflowNodeMeta(resolvedType).defaultTitle),
          nodeType: resolvedType,
        },
      }
    })
    const edges: Edge[] = (parsed.edges ?? []).map((e, idx) => {
      const srcType = nodeTypeMap.get(e.source) ?? ''
      const rawBranch = extractEdgeBranch(e)
      const branch =
        srcType === 'condition' && rawBranch
          ? normalizeConditionBranch(rawBranch)
          : srcType === 'switch' && rawBranch
            ? rawBranch === 'else' || rawBranch === '*'
              ? 'default'
              : rawBranch
            : rawBranch
      const nextData: Record<string, unknown> = { ...(e.data ?? {}) }
      if (branch) {
        nextData.branch = branch
      }
      const sourceHandle =
        e.sourceHandle ||
        (srcType === 'condition' &&
        (branch === 'true' || branch === 'false' || branch === 'default')
          ? branch
          : undefined)
      const label =
        typeof e.label === 'string' && e.label.trim()
          ? e.label
          : srcType === 'condition' && branch
            ? formatConditionBranchLabel(branch)
            : branch && srcType === 'switch'
              ? branch
              : e.label
      return {
        id: e.id ?? `e-${e.source}-${e.target}-${idx}`,
        source: e.source,
        target: e.target,
        ...(sourceHandle ? { sourceHandle } : {}),
        ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
        ...(label !== undefined ? { label } : {}),
        ...(Object.keys(nextData).length > 0 ? { data: nextData } : {}),
      }
    })
    return { nodes, edges }
  } catch {
    return {
      nodes: [],
      edges: [],
      parseError: '工作流定义 JSON 解析失败，无法无损编辑，已阻止覆盖保存',
    }
  }
}

export function serializeWorkflowDefinition(nodes: Node[], edges: Edge[]): string {
  const nodeTypeMap = new Map<string, string>()
  for (const n of nodes) {
    nodeTypeMap.set(n.id, normalizeWorkflowNodeType(n.data?.nodeType))
  }
  return JSON.stringify({
    nodes: nodes.map((n) => ({
      id: n.id,
      type: String(n.data?.nodeType ?? 'llm'),
      position: n.position,
      data: n.data,
    })),
    edges: edges.map((e) => {
      const srcType = nodeTypeMap.get(e.source) ?? ''
      const rawData = (e.data ?? {}) as Record<string, unknown>
      const rawBranch = extractEdgeBranch({
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? undefined,
        label: typeof e.label === 'string' ? e.label : undefined,
        data: rawData,
      })
      const branch =
        srcType === 'condition' && rawBranch ? normalizeConditionBranch(rawBranch) : rawBranch
      const data: Record<string, unknown> = { ...rawData }
      if (branch) {
        data.branch = branch
      }
      const out: Record<string, unknown> = {
        id: e.id,
        source: e.source,
        target: e.target,
      }
      if (e.sourceHandle) out.sourceHandle = e.sourceHandle
      if (e.targetHandle) out.targetHandle = e.targetHandle
      if (branch) out.branch = branch
      if (typeof e.label === 'string' && e.label) out.label = e.label
      if (Object.keys(data).length > 0) out.data = data
      return out
    }),
  })
}

export function nodeSupportsMaxRetries(
  nodeType: string,
  nodeData: Record<string, unknown>,
): boolean {
  if (nodeType === 'llm' || nodeType === 'rag' || nodeType === 'code') return true
  if (nodeType === 'http') {
    const method = String(nodeData.method ?? 'GET').toUpperCase()
    return method === 'GET' || method === 'HEAD' || nodeData.idempotent === true
  }
  return false
}
