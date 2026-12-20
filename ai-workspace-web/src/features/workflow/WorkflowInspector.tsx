import type { Node } from '@xyflow/react'
import { RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Agent } from '@/api/agent'
import {
  Badge,
  Button,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  Select,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Textarea,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { appShell } from '@/styles/design'
import type { ChatModel, KnowledgeBase } from '@/types'
import {
  getWorkflowNodeMeta,
  nodeSupportsMaxRetries,
  normalizeWorkflowNodeType,
} from './workflowDefinition'

export interface WorkflowInspectorProps {
  selectedNode: Node | null
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
  models: ChatModel[]
  modelsError?: string | null
  onRetryModels?: () => void
  knowledgeBases: KnowledgeBase[]
  kbsError?: string | null
  onRetryKbs?: () => void
  agents: Agent[]
  agentsError?: string | null
  onRetryAgents?: () => void
  onUpdateNodeData: (patch: Record<string, unknown>) => void
  onDeleteNode: () => void
}

function useIsDesktopLg(): boolean {
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
    return window.matchMedia('(min-width: 1024px)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia('(min-width: 1024px)')
    const sync = () => setIsDesktop(mql.matches)
    sync()
    mql.addEventListener('change', sync)
    return () => mql.removeEventListener('change', sync)
  }, [])

  return isDesktop
}

export function WorkflowInspector({
  selectedNode,
  mobileOpen,
  onMobileOpenChange,
  models,
  modelsError,
  onRetryModels,
  knowledgeBases,
  kbsError,
  onRetryKbs,
  agents,
  agentsError,
  onRetryAgents,
  onUpdateNodeData,
  onDeleteNode,
}: WorkflowInspectorProps) {
  const isDesktop = useIsDesktopLg()
  const nodeData = (selectedNode?.data ?? {}) as Record<string, unknown>
  const nodeType = selectedNode ? normalizeWorkflowNodeType(nodeData.nodeType) : ''
  const meta = selectedNode ? getWorkflowNodeMeta(nodeData.nodeType) : null

  const enabledModels = models.filter((m) => m.enabled === 1)
  const currentModel = typeof nodeData.model === 'string' ? nodeData.model : ''
  const hasCustomModel =
    Boolean(currentModel) && !enabledModels.some((m) => m.modelName === currentModel)

  const currentKbId =
    nodeData.kbId !== undefined && nodeData.kbId !== null && nodeData.kbId !== ''
      ? Number(nodeData.kbId)
      : undefined
  const hasMissingKb =
    currentKbId !== undefined &&
    Number.isFinite(currentKbId) &&
    !knowledgeBases.some((kb) => kb.id === currentKbId)

  const currentAgentId =
    nodeData.agentId !== undefined && nodeData.agentId !== null && nodeData.agentId !== ''
      ? Number(nodeData.agentId)
      : undefined
  const hasMissingAgent =
    currentAgentId !== undefined &&
    Number.isFinite(currentAgentId) &&
    !agents.some((a) => a.id === currentAgentId)

  const renderInspectorBody = () => (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      {selectedNode && meta ? (
        <div className="space-y-4">
          <FormField label="节点名称" htmlFor="wf-node-label">
            <Input
              id="wf-node-label"
              size="sm"
              value={String(nodeData.label ?? '')}
              onChange={(e) => onUpdateNodeData({ label: e.target.value })}
            />
          </FormField>

          {nodeType === 'llm' ? (
            <>
              {modelsError ? (
                <InlineAlert variant="warning" title="模型列表加载失败">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{modelsError}</span>
                    {onRetryModels ? (
                      <Button variant="outline" size="xs" onClick={onRetryModels}>
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        重试
                      </Button>
                    ) : null}
                  </div>
                </InlineAlert>
              ) : null}

              <FormField
                label="模型（可选）"
                htmlFor="wf-node-model"
                hint={
                  enabledModels.length > 0
                    ? '留空将使用平台默认模型'
                    : '暂无可选模型，可留空或直接填写模型名称'
                }
              >
                {enabledModels.length > 0 ? (
                  <Select
                    id="wf-node-model"
                    size="sm"
                    value={currentModel}
                    onChange={(e) => onUpdateNodeData({ model: e.target.value })}
                  >
                    <option value="">使用系统默认模型</option>
                    {enabledModels.map((m) => (
                      <option key={m.id ?? m.modelName} value={m.modelName}>
                        {m.modelName}
                        {m.provider ? ` (${m.provider})` : ''}
                      </option>
                    ))}
                    {hasCustomModel ? (
                      <option value={currentModel}>{currentModel}（当前配置）</option>
                    ) : null}
                  </Select>
                ) : (
                  <Input
                    id="wf-node-model"
                    size="sm"
                    value={currentModel}
                    placeholder="留空使用默认模型"
                    onChange={(e) => onUpdateNodeData({ model: e.target.value })}
                  />
                )}
              </FormField>

              <FormField label="Prompt 模板" htmlFor="wf-node-prompt">
                <Textarea
                  id="wf-node-prompt"
                  rows={5}
                  placeholder="输入提示词模板，可引用上游变量…"
                  value={String(nodeData.prompt ?? '')}
                  onChange={(e) => onUpdateNodeData({ prompt: e.target.value })}
                />
              </FormField>
            </>
          ) : null}

          {nodeType === 'rag' ? (
            <div className="space-y-3">
              {kbsError ? (
                <InlineAlert variant="warning" title="知识库列表加载失败">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{kbsError}</span>
                    {onRetryKbs ? (
                      <Button variant="outline" size="xs" onClick={onRetryKbs}>
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        重试
                      </Button>
                    ) : null}
                  </div>
                </InlineAlert>
              ) : null}

              <FormField
                label="关联知识库"
                htmlFor="wf-node-kb"
                hint="运行时由网关按当前用户归属核对知识库权限"
              >
                {knowledgeBases.length > 0 ? (
                  <Select
                    id="wf-node-kb"
                    size="sm"
                    value={currentKbId !== undefined ? String(currentKbId) : ''}
                    onChange={(e) =>
                      onUpdateNodeData({
                        kbId: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  >
                    <option value="">请选择知识库</option>
                    {knowledgeBases.map((kb) => (
                      <option key={kb.id} value={String(kb.id)}>
                        {kb.kbName} (#{kb.id})
                      </option>
                    ))}
                    {hasMissingKb ? (
                      <option value={String(currentKbId)}>知识库 #{currentKbId}（当前配置）</option>
                    ) : null}
                  </Select>
                ) : (
                  <Input
                    id="wf-node-kb"
                    size="sm"
                    type="number"
                    className="tabular-nums"
                    placeholder="输入知识库 ID"
                    value={currentKbId !== undefined ? String(currentKbId) : ''}
                    onChange={(e) =>
                      onUpdateNodeData({
                        kbId: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                )}
              </FormField>

              {knowledgeBases.length > 0 && currentKbId !== undefined ? (
                <div className="flex items-center justify-between rounded-[var(--radius-sm)] border border-line bg-surface-subtle/60 px-2.5 py-1.5 text-[11px] text-ink-muted">
                  <span>已绑定知识库 ID</span>
                  <span className="font-mono text-ink tabular-nums">#{currentKbId}</span>
                </div>
              ) : null}
            </div>
          ) : null}

          {nodeType === 'agent' ? (
            <div className="space-y-3">
              {agentsError ? (
                <InlineAlert variant="warning" title="Agent 列表加载失败">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{agentsError}</span>
                    {onRetryAgents ? (
                      <Button variant="outline" size="xs" onClick={onRetryAgents}>
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        重试
                      </Button>
                    ) : null}
                  </div>
                </InlineAlert>
              ) : null}

              <FormField
                label="关联 Agent"
                htmlFor="wf-node-agent"
                hint="运行时由网关解析当前用户拥有的 Agent 配置快照"
              >
                {agents.length > 0 ? (
                  <Select
                    id="wf-node-agent"
                    size="sm"
                    value={currentAgentId !== undefined ? String(currentAgentId) : ''}
                    onChange={(e) =>
                      onUpdateNodeData({
                        agentId: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  >
                    <option value="">请选择 Agent</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={String(agent.id)}>
                        {agent.name} (#{agent.id})
                      </option>
                    ))}
                    {hasMissingAgent ? (
                      <option value={String(currentAgentId)}>
                        Agent #{currentAgentId}（当前配置）
                      </option>
                    ) : null}
                  </Select>
                ) : (
                  <Input
                    id="wf-node-agent"
                    size="sm"
                    type="number"
                    className="tabular-nums"
                    placeholder="输入 Agent ID"
                    value={currentAgentId !== undefined ? String(currentAgentId) : ''}
                    onChange={(e) =>
                      onUpdateNodeData({
                        agentId: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                )}
              </FormField>

              {agents.length > 0 && currentAgentId !== undefined ? (
                <div className="flex items-center justify-between rounded-[var(--radius-sm)] border border-line bg-surface-subtle/60 px-2.5 py-1.5 text-[11px] text-ink-muted">
                  <span>已绑定 Agent ID</span>
                  <span className="font-mono text-ink tabular-nums">#{currentAgentId}</span>
                </div>
              ) : null}
            </div>
          ) : null}

          {nodeType === 'code' || nodeType === 'condition' ? (
            <FormField
              label="有界 AST 表达式"
              htmlFor="wf-node-expr"
              hint="支持直接引用变量（如 input != &quot;&quot;、len(input) &gt; 0）或 {{input}}；未定义变量会报错，禁止属性访问与任意函数"
            >
              <Textarea
                id="wf-node-expr"
                rows={4}
                className="font-mono text-xs"
                placeholder='输入有界 AST 表达式，如 input != ""'
                value={String(nodeData.expression ?? '')}
                onChange={(e) => onUpdateNodeData({ expression: e.target.value })}
              />
            </FormField>
          ) : null}

          {nodeType === 'approval' ? (
            <InlineAlert variant="info" title="人工审批节点">
              执行到此节点时会暂停流程并在「待审批」列表生成任务，审批通过后从检查点继续执行。
            </InlineAlert>
          ) : null}

          {nodeType === 'http' ? (
            <>
              <FormField label="HTTP 方法" htmlFor="wf-node-method">
                <Select
                  id="wf-node-method"
                  size="sm"
                  value={String(nodeData.method ?? 'GET')}
                  onChange={(e) => {
                    const method = e.target.value
                    onUpdateNodeData(
                      nodeSupportsMaxRetries('http', { ...nodeData, method })
                        ? { method }
                        : { method, maxRetries: 0, max_retries: undefined },
                    )
                  }}
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                </Select>
              </FormField>

              <FormField
                label="公网 URL"
                htmlFor="wf-node-url"
                hint="仅允许公网地址，禁止访问内网或本地环回地址"
              >
                <Input
                  id="wf-node-url"
                  size="sm"
                  value={String(nodeData.url ?? '')}
                  onChange={(e) => onUpdateNodeData({ url: e.target.value })}
                  placeholder="https://api.example.com/..."
                />
              </FormField>
            </>
          ) : null}

          {nodeSupportsMaxRetries(nodeType, nodeData) ? (
            <FormField
              label="最大重试次数（0–10）"
              htmlFor="wf-node-retry"
              hint="仅适用于幂等/只读节点，失败后最多自动重试 10 次"
            >
              <Input
                id="wf-node-retry"
                size="sm"
                type="number"
                min={0}
                max={10}
                className="tabular-nums"
                value={Number(nodeData.maxRetries ?? 0)}
                onChange={(e) =>
                  onUpdateNodeData({
                    maxRetries: Math.min(10, Math.max(0, Number(e.target.value) || 0)),
                  })
                }
              />
            </FormField>
          ) : null}

          <div className="border-t border-line pt-3">
            <Button
              variant="destructive-outline"
              size="sm"
              className="w-full"
              onClick={onDeleteNode}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              删除此节点
            </Button>
          </div>
        </div>
      ) : (
        <EmptyState
          compact
          icon={<SlidersHorizontal className="h-4 w-4" aria-hidden="true" />}
          title="未选中节点"
          description="点击画布中的任意节点以查看和编辑其属性参数"
        />
      )}
    </div>
  )

  if (isDesktop) {
    return (
      <aside
        aria-label="节点属性"
        className={cn(
          'hidden shrink-0 flex-col border-l border-line bg-surface lg:flex',
          appShell.inspectorPanel,
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <span className="text-xs font-semibold text-ink">节点属性</span>
          {selectedNode && meta ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono text-[11px] text-ink-muted">
                {selectedNode.id}
              </span>
              <Badge variant={meta.badgeVariant} className="shrink-0 px-1.5 py-0 text-[10px]">
                {meta.label}
              </Badge>
            </div>
          ) : null}
        </div>

        {renderInspectorBody()}
      </aside>
    )
  }

  return (
    <Sheet open={mobileOpen && selectedNode !== null} onOpenChange={onMobileOpenChange}>
      <SheetContent side="right" className={cn('max-w-[92vw] p-0', appShell.inspectorPanel)}>
        <SheetHeader className="bg-surface py-3">
          <div className="flex items-center gap-2">
            <SheetTitle>节点属性</SheetTitle>
            {selectedNode && meta ? (
              <Badge variant={meta.badgeVariant} className="shrink-0 px-1.5 py-0 text-[10px]">
                {meta.label}
              </Badge>
            ) : null}
          </div>
          <SheetDescription className="font-mono">
            {selectedNode ? `节点 ID：${selectedNode.id}` : '查看和编辑选中节点的属性参数'}
          </SheetDescription>
        </SheetHeader>
        {renderInspectorBody()}
      </SheetContent>
    </Sheet>
  )
}
