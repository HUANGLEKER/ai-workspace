import { Handle, type NodeProps, Position } from '@xyflow/react'
import {
  BookOpen,
  Bot,
  Box,
  Code2,
  Cpu,
  Flag,
  GitBranch,
  Globe,
  Play,
  ShieldCheck,
} from 'lucide-react'
import { memo } from 'react'
import { Badge } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useWorkflowLookup } from './WorkflowLookupContext'
import { getWorkflowNodeMeta, type WorkflowNodeMetaType } from './workflowDefinition'

const NODE_ICONS: Record<WorkflowNodeMetaType, typeof Cpu> = {
  start: Play,
  end: Flag,
  llm: Cpu,
  rag: BookOpen,
  agent: Bot,
  code: Code2,
  condition: GitBranch,
  approval: ShieldCheck,
  http: Globe,
  unknown: Box,
}

function buildNodeSummary(
  nodeType: WorkflowNodeMetaType,
  rawTypeLabel: string,
  data: Record<string, unknown>,
  kbNames: Map<number, string>,
  agentNames: Map<number, string>,
): string {
  switch (nodeType) {
    case 'start':
      return '流程入口'
    case 'end':
      return '流程出口'
    case 'llm': {
      const model = typeof data.model === 'string' ? data.model.trim() : ''
      if (model) return `模型：${model}`
      const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : ''
      return prompt ? prompt : '使用默认模型'
    }
    case 'rag': {
      const kbId = typeof data.kbId === 'number' ? data.kbId : Number(data.kbId)
      if (Number.isFinite(kbId) && kbId > 0) {
        return kbNames.get(kbId) ?? `知识库 #${kbId}`
      }
      return '未选择知识库'
    }
    case 'agent': {
      const agentId = typeof data.agentId === 'number' ? data.agentId : Number(data.agentId)
      if (Number.isFinite(agentId) && agentId > 0) {
        return agentNames.get(agentId) ?? `Agent #${agentId}`
      }
      return '未选择 Agent'
    }
    case 'code':
    case 'condition': {
      const expr = typeof data.expression === 'string' ? data.expression.trim() : ''
      return expr || '未配置表达式'
    }
    case 'approval':
      return '等待人工确认后继续'
    case 'http': {
      const method = typeof data.method === 'string' && data.method ? data.method : 'GET'
      const url = typeof data.url === 'string' ? data.url.trim() : ''
      return url ? `${method} ${url}` : `${method} · 未配置地址`
    }
    case 'unknown':
      return rawTypeLabel ? `运行时节点类型：${rawTypeLabel}` : '自定义节点'
  }
}

export const WorkflowNode = memo(function WorkflowNode({ data, selected }: NodeProps) {
  const nodeData = (data ?? {}) as Record<string, unknown>
  const meta = getWorkflowNodeMeta(nodeData.nodeType)
  const Icon = NODE_ICONS[meta.type]
  const { kbNames, agentNames } = useWorkflowLookup()

  const label = String(nodeData.label ?? meta.defaultTitle)
  const maxRetries = Number(nodeData.maxRetries ?? 0)
  const summary = buildNodeSummary(meta.type, meta.label, nodeData, kbNames, agentNames)

  return (
    <div
      className={cn(
        'relative w-[216px] overflow-hidden rounded-[var(--radius-panel)] border bg-surface text-ink transition-[border-color,box-shadow] duration-[var(--duration-fast)]',
        selected ? 'border-primary ring-2 ring-primary/25' : 'border-line hover:border-line-strong',
      )}
    >
      {/* 2px color-coded top accent stripe */}
      <div className={cn('h-0.5 w-full', meta.accentClass)} aria-hidden="true" />

      <div className="space-y-1.5 px-3 py-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-line bg-surface-subtle text-ink-secondary">
              <Icon className="h-3 w-3" aria-hidden="true" />
            </span>
            <Badge variant={meta.badgeVariant} className="px-1.5 py-0 text-[10px]">
              {meta.label}
            </Badge>
          </div>
          {maxRetries > 0 ? (
            <span className="shrink-0 rounded-[var(--radius-sm)] border border-line bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink-muted tabular-nums">
              重试 {maxRetries}
            </span>
          ) : null}
        </div>

        <div className="truncate text-[13px] font-semibold leading-5 text-ink">{label}</div>
        <div className="truncate text-[11px] leading-4 text-ink-muted">{summary}</div>
      </div>

      {meta.type !== 'start' ? (
        <Handle
          type="target"
          position={Position.Left}
          className="!h-2.5 !w-2.5 !border-2 !border-line-strong !bg-surface hover:!border-primary"
        />
      ) : null}
      {meta.type === 'condition' ? (
        <>
          <span
            className="pointer-events-none absolute right-2 top-[30%] -translate-y-1/2 font-mono text-[9px] font-medium text-success"
            aria-hidden="true"
          >
            是
          </span>
          <Handle
            id="true"
            type="source"
            position={Position.Right}
            style={{ top: '30%' }}
            aria-label="条件为真出口"
            className="!h-2.5 !w-2.5 !border-2 !border-success !bg-surface hover:!border-primary"
          />
          <span
            className="pointer-events-none absolute right-2 top-[70%] -translate-y-1/2 font-mono text-[9px] font-medium text-danger"
            aria-hidden="true"
          >
            否
          </span>
          <span
            className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-medium text-ink-muted"
            aria-hidden="true"
          >
            默认
          </span>
          <Handle
            id="default"
            type="source"
            position={Position.Right}
            aria-label="条件默认出口"
            className="!h-2.5 !w-2.5 !border-2 !border-line-strong !bg-surface hover:!border-primary"
          />
          <Handle
            id="false"
            type="source"
            position={Position.Right}
            style={{ top: '70%' }}
            aria-label="条件为假出口"
            className="!h-2.5 !w-2.5 !border-2 !border-danger !bg-surface hover:!border-primary"
          />
        </>
      ) : meta.type !== 'end' ? (
        <Handle
          type="source"
          position={Position.Right}
          className="!h-2.5 !w-2.5 !border-2 !border-line-strong !bg-surface hover:!border-primary"
        />
      ) : null}
    </div>
  )
})
