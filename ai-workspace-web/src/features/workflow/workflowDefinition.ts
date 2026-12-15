import type { Edge, Node } from '@xyflow/react'

export type WorkflowNodeKind =
  | 'start'
  | 'end'
  | 'llm'
  | 'rag'
  | 'agent'
  | 'code'
  | 'condition'
  | 'approval'
  | 'http'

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
  if (Object.prototype.hasOwnProperty.call(WORKFLOW_NODE_META, key)) {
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

interface RawWorkflowDef {
  nodes?: {
    id: string
    type?: string
    data?: Record<string, unknown>
    position?: { x: number; y: number }
  }[]
  edges?: { id?: string; source: string; target: string; label?: string }[]
}

export const WORKFLOW_RF_NODE_TYPE = 'workflowNode'

export function parseWorkflowDefinition(def?: string): { nodes: Node[]; edges: Edge[] } {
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
    const nodes: Node[] = (parsed.nodes ?? []).map((n, idx) => {
      const resolvedType =
        n.type && n.type !== WORKFLOW_RF_NODE_TYPE ? n.type : String(n.data?.nodeType ?? 'llm')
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
    const edges: Edge[] = (parsed.edges ?? []).map((e, idx) => ({
      id: e.id ?? `e-${e.source}-${e.target}-${idx}`,
      source: e.source,
      target: e.target,
      label: e.label,
    }))
    return { nodes, edges }
  } catch {
    return { nodes: [], edges: [] }
  }
}

export function serializeWorkflowDefinition(nodes: Node[], edges: Edge[]): string {
  return JSON.stringify({
    nodes: nodes.map((n) => ({
      id: n.id,
      type: String(n.data?.nodeType ?? 'llm'),
      position: n.position,
      data: n.data,
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: typeof e.label === 'string' ? e.label : undefined,
    })),
  })
}
