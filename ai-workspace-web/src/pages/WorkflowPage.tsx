import { streamEventSSE } from '@/api/sse'
import {
  type Workflow,
  type WorkflowApproval,
  type WorkflowRunEvent,
  type WorkflowRunRecord,
  addWorkflow,
  approveWorkflowApproval,
  cancelWorkflowRun,
  deleteWorkflow,
  isWorkflowTerminal,
  listWorkflowApprovals,
  listWorkflowRunSteps,
  listWorkflows,
  pageWorkflowRuns,
  rejectWorkflowApproval,
  runWorkflow,
  updateWorkflow,
} from '@/api/workflow'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  PageHeader,
  PageShell,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import {
  Background,
  Controls,
  type Edge,
  MiniMap,
  type Node,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Check, Eye, Play, Plus, Save, Trash2, X, XCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

interface RawWorkflowDef {
  nodes?: {
    id: string
    type?: string
    data?: Record<string, unknown>
    position?: { x: number; y: number }
  }[]
  edges?: { id?: string; source: string; target: string; label?: string }[]
}

function parseDefinition(def?: string): { nodes: Node[]; edges: Edge[] } {
  if (!def) {
    return {
      nodes: [
        { id: 'start', position: { x: 80, y: 120 }, data: { label: 'Start', nodeType: 'start' } },
        {
          id: 'llm-1',
          position: { x: 320, y: 120 },
          data: { label: 'LLM 节点', nodeType: 'llm', prompt: '', model: '' },
        },
      ],
      edges: [{ id: 'e-start-llm-1', source: 'start', target: 'llm-1' }],
    }
  }
  try {
    const parsed = JSON.parse(def) as RawWorkflowDef
    const nodes: Node[] = (parsed.nodes ?? []).map((n, idx) => ({
      id: n.id,
      position: n.position ?? { x: 100 + idx * 220, y: 120 },
      data: {
        ...(n.data ?? {}),
        label: String(n.data?.label ?? n.type ?? n.id),
        nodeType: n.type ?? String(n.data?.nodeType ?? 'llm'),
      },
    }))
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

function serializeDefinition(nodes: Node[], edges: Edge[]): string {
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

export function WorkflowPage() {
  const qc = useQueryClient()
  const [selectedId, setSelectedId] = useState<number | undefined>()
  const [wfName, setWfName] = useState('')
  const [wfDesc, setWfDesc] = useState('')
  const [runInput, setRunInput] = useState('')
  const [runPage, setRunPage] = useState(1)
  const [liveEvents, setLiveEvents] = useState<WorkflowRunEvent[]>([])
  const [activeRunId, setActiveRunId] = useState<number | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [inspectRunId, setInspectRunId] = useState<number | null>(null)
  const streamAbortRef = useRef<AbortController | null>(null)

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])

  const onConnect = useCallback(
    (connection: Parameters<typeof addEdge>[0]) => setEdges((eds) => addEdge(connection, eds)),
    [setEdges],
  )

  useEffect(() => () => streamAbortRef.current?.abort(), [])

  const workflowsQuery = useQuery({ queryKey: ['workflows'], queryFn: listWorkflows })
  const runsQuery = useQuery({
    queryKey: ['workflow-runs', runPage],
    queryFn: () => pageWorkflowRuns(runPage, 10),
  })
  const approvalsQuery = useQuery({
    queryKey: ['workflow-approvals'],
    queryFn: () => listWorkflowApprovals('PENDING'),
  })
  const runStepsQuery = useQuery({
    queryKey: ['workflow-run-steps', inspectRunId],
    queryFn: () => listWorkflowRunSteps(inspectRunId!),
    enabled: inspectRunId !== null,
  })

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null

  function updateSelectedNodeData(patch: Record<string, unknown>) {
    if (!selectedNodeId) return
    setNodes((prev) =>
      prev.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n)),
    )
  }

  function deleteSelectedNode() {
    if (!selectedNodeId) return
    setNodes((prev) => prev.filter((n) => n.id !== selectedNodeId))
    setEdges((prev) =>
      prev.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId),
    )
    setSelectedNodeId(null)
  }

  function loadWorkflow(wf: Workflow) {
    setSelectedId(wf.id)
    setWfName(wf.name)
    setWfDesc(wf.description || '')
    setSelectedNodeId(null)
    const { nodes: n, edges: e } = parseDefinition(wf.definition)
    setNodes(n)
    setEdges(e)
  }

  function startNewWorkflow() {
    setSelectedId(undefined)
    setWfName('新建工作流')
    setWfDesc('')
    setSelectedNodeId(null)
    const { nodes: n, edges: e } = parseDefinition()
    setNodes(n)
    setEdges(e)
  }

  function addNode(nodeType: string, label: string) {
    const id = `${nodeType}-${Date.now().toString(36)}`
    setNodes((prev) => [
      ...prev,
      {
        id,
        position: { x: 140 + prev.length * 60, y: 120 + (prev.length % 3) * 70 },
        data: { label, nodeType, maxRetries: 0 },
      },
    ])
    setSelectedNodeId(id)
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: Workflow = {
        ...(selectedId ? { id: selectedId } : {}),
        name: wfName.trim() || '未命名工作流',
        description: wfDesc.trim(),
        definition: serializeDefinition(nodes, edges),
        enabled: 1,
      }
      if (selectedId) await updateWorkflow(payload)
      else await addWorkflow(payload)
    },
    onSuccess: () => {
      toast.success('工作流已保存')
      void qc.invalidateQueries({ queryKey: ['workflows'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteWorkflow,
    onSuccess: (_, id) => {
      if (selectedId === id) {
        setSelectedId(undefined)
        setSelectedNodeId(null)
      }
      toast.success('工作流已删除')
      void qc.invalidateQueries({ queryKey: ['workflows'] })
    },
  })

  async function handleRunWorkflow() {
    if (!selectedId) {
      toast.warning('请先保存或选择一个工作流')
      return
    }
    const key =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `wf-${Date.now()}-${Math.random().toString(36).slice(2)}`
    try {
      const accepted = await runWorkflow(selectedId, runInput, false, key)
      toast.success(`已受理运行 Run #${accepted.runId}`)
      setActiveRunId(accepted.runId)
      setLiveEvents([])
      void qc.invalidateQueries({ queryKey: ['workflow-runs'] })

      streamAbortRef.current?.abort()
      const ctrl = new AbortController()
      streamAbortRef.current = ctrl
      void streamEventSSE(accepted.eventsUrl || `/api/workflow/run/${accepted.runId}/events`, {
        signal: ctrl.signal,
        onEvent: (frame) => {
          try {
            const evt = JSON.parse(frame.data) as WorkflowRunEvent
            setLiveEvents((prev) => [...prev, evt])
            if (evt.status && isWorkflowTerminal(evt.status)) {
              void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
              void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
            }
          } catch {
            // ignore non-JSON heartbeat
          }
        },
        onDone: () => {
          void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
        },
        onError: (err) => toast.error(err),
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '启动工作流失败')
    }
  }

  const cancelMutation = useMutation({
    mutationFn: cancelWorkflowRun,
    onSuccess: () => {
      toast.success('已请求取消运行')
      void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
    },
  })

  const approveMutation = useMutation({
    mutationFn: ({ id, approve }: { id: number; approve: boolean }) =>
      approve ? approveWorkflowApproval(id) : rejectWorkflowApproval(id),
    onSuccess: () => {
      toast.success('审批决定已提交')
      void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
      void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
    },
  })

  const runColumns: ColumnDef<WorkflowRunRecord>[] = [
    { accessorKey: 'id', header: 'Run ID' },
    { accessorKey: 'workflowId', header: 'Workflow ID' },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => {
        const s = row.original.status
        const variant =
          s === 'SUCCEEDED'
            ? 'success'
            : s === 'FAILED' || s === 'UNKNOWN'
              ? 'danger'
              : s === 'APPROVAL_REQUIRED' || s === 'WAITING'
                ? 'warning'
                : 'default'
        return <Badge variant={variant}>{s}</Badge>
      },
    },
    {
      accessorKey: 'currentNodeId',
      header: '当前节点',
      cell: ({ row }) => row.original.currentNodeId || '—',
    },
    { accessorKey: 'createTime', header: '创建时间' },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => setInspectRunId(row.original.id)}>
            <Eye className="h-3.5 w-3.5" />
            步骤
          </Button>
          {!isWorkflowTerminal(row.original.status) ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => cancelMutation.mutate(row.original.id)}
            >
              <XCircle className="h-3.5 w-3.5" />
              取消
            </Button>
          ) : null}
        </div>
      ),
    },
  ]

  const approvalColumns: ColumnDef<WorkflowApproval>[] = [
    { accessorKey: 'id', header: '审批 ID' },
    { accessorKey: 'runId', header: 'Run ID' },
    { accessorKey: 'nodeId', header: '节点' },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => <Badge variant="warning">{row.original.status}</Badge>,
    },
    {
      id: 'actions',
      header: '审批',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            onClick={() => approveMutation.mutate({ id: row.original.id, approve: true })}
          >
            <Check className="h-3.5 w-3.5" />
            通过
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => approveMutation.mutate({ id: row.original.id, approve: false })}
          >
            <X className="h-3.5 w-3.5" />
            拒绝
          </Button>
        </div>
      ),
    },
  ]

  const nodeType = String(selectedNode?.data?.nodeType ?? 'llm')

  return (
    <PageShell>
      <PageHeader
        title="工作流编排"
        description="基于原版 React Flow (@xyflow/react) 的 DAG 可视化编排、节点属性检查器、幂等异步运行与人工审批"
        actions={
          <Button onClick={startNewWorkflow}>
            <Plus className="h-4 w-4" />
            新建工作流
          </Button>
        }
      />

      <Tabs defaultValue="editor">
        <TabsList>
          <TabsTrigger value="editor">画布编排</TabsTrigger>
          <TabsTrigger value="runs">运行记录</TabsTrigger>
          <TabsTrigger value="approvals">待审批 ({approvalsQuery.data?.length ?? 0})</TabsTrigger>
        </TabsList>

        <TabsContent value="editor" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Workflow list */}
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>工作流列表</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {(workflowsQuery.data ?? []).map((wf) => (
                  <div
                    key={wf.id}
                    className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-sm ${
                      selectedId === wf.id
                        ? 'bg-accent text-accent-fg font-medium'
                        : 'hover:bg-surface-sunken'
                    }`}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left cursor-pointer"
                      onClick={() => loadWorkflow(wf)}
                    >
                      {wf.name}
                    </button>
                    {wf.id ? (
                      <button
                        type="button"
                        aria-label="删除工作流"
                        className="text-ink-muted hover:text-danger cursor-pointer"
                        onClick={() => {
                          if (window.confirm(`确认删除工作流「${wf.name}」？`)) {
                            deleteMutation.mutate(wf.id!)
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Canvas */}
            <div className="space-y-3 lg:col-span-6">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={wfName}
                  onChange={(e) => setWfName(e.target.value)}
                  placeholder="工作流名称"
                  className="w-48"
                />
                <Input
                  value={wfDesc}
                  onChange={(e) => setWfDesc(e.target.value)}
                  placeholder="描述（可选）"
                  className="flex-1 min-w-[140px]"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                >
                  <Save className="h-3.5 w-3.5" />
                  保存
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-ink-muted mr-1">节点：</span>
                {[
                  ['llm', 'LLM'],
                  ['rag', 'RAG'],
                  ['agent', 'Agent'],
                  ['code', 'AST 表达式'],
                  ['condition', '条件'],
                  ['approval', '审批'],
                  ['http', 'HTTP'],
                ].map(([type, label]) => (
                  <Button
                    key={type}
                    variant="secondary"
                    size="sm"
                    onClick={() => addNode(type, `${label} 节点`)}
                  >
                    + {label}
                  </Button>
                ))}
              </div>

              <div className="h-[440px] w-full overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface">
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onNodeClick={(_, node) => setSelectedNodeId(node.id)}
                  onPaneClick={() => setSelectedNodeId(null)}
                  fitView
                >
                  <Background />
                  <Controls />
                  <MiniMap />
                </ReactFlow>
              </div>

              <div className="flex items-center gap-2">
                <Input
                  value={runInput}
                  onChange={(e) => setRunInput(e.target.value)}
                  placeholder="输入运行参数文本或 JSON…"
                />
                <Button disabled={!selectedId} onClick={() => void handleRunWorkflow()}>
                  <Play className="h-4 w-4" />
                  异步运行
                </Button>
              </div>

              {activeRunId ? (
                <Card>
                  <CardHeader>
                    <CardTitle>实时事件流 (Run #{activeRunId})</CardTitle>
                  </CardHeader>
                  <CardContent className="max-h-44 overflow-y-auto space-y-1 font-mono text-xs">
                    {liveEvents.length === 0 ? (
                      <div className="text-ink-muted">等待事件推送…</div>
                    ) : (
                      liveEvents.map((e) => (
                        <div key={`${e.runId}-${e.sequence}`} className="flex items-center gap-2">
                          <span className="text-ink-muted">#{e.sequence}</span>
                          <Badge variant="outline">{e.type}</Badge>
                          {e.status ? <Badge variant="secondary">{e.status}</Badge> : null}
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              ) : null}
            </div>

            {/* Right-hand Node Property Inspector */}
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>节点属性</CardTitle>
              </CardHeader>
              <CardContent>
                {selectedNode ? (
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-ink-muted">{selectedNode.id}</span>
                      <Badge variant="outline">{nodeType}</Badge>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="wf-node-label" className="font-medium text-ink">
                        节点名称
                      </label>
                      <Input
                        id="wf-node-label"
                        value={String(selectedNode.data?.label ?? '')}
                        onChange={(e) => updateSelectedNodeData({ label: e.target.value })}
                      />
                    </div>

                    {nodeType === 'llm' ? (
                      <>
                        <div className="space-y-1">
                          <label htmlFor="wf-node-model" className="font-medium text-ink">
                            模型名称（可选）
                          </label>
                          <Input
                            id="wf-node-model"
                            value={String(selectedNode.data?.model ?? '')}
                            onChange={(e) => updateSelectedNodeData({ model: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="wf-node-prompt" className="font-medium text-ink">
                            Prompt 模板
                          </label>
                          <Textarea
                            id="wf-node-prompt"
                            rows={4}
                            value={String(selectedNode.data?.prompt ?? '')}
                            onChange={(e) => updateSelectedNodeData({ prompt: e.target.value })}
                          />
                        </div>
                      </>
                    ) : null}

                    {nodeType === 'rag' ? (
                      <div className="space-y-1">
                        <label htmlFor="wf-node-kb" className="font-medium text-ink">
                          知识库 ID
                        </label>
                        <Input
                          id="wf-node-kb"
                          type="number"
                          value={String(selectedNode.data?.kbId ?? '')}
                          onChange={(e) =>
                            updateSelectedNodeData({
                              kbId: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </div>
                    ) : null}

                    {nodeType === 'agent' ? (
                      <div className="space-y-1">
                        <label htmlFor="wf-node-agent" className="font-medium text-ink">
                          Agent ID
                        </label>
                        <Input
                          id="wf-node-agent"
                          type="number"
                          value={String(selectedNode.data?.agentId ?? '')}
                          onChange={(e) =>
                            updateSelectedNodeData({
                              agentId: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </div>
                    ) : null}

                    {nodeType === 'code' || nodeType === 'condition' ? (
                      <div className="space-y-1">
                        <label htmlFor="wf-node-expr" className="font-medium text-ink">
                          有界 AST 表达式
                        </label>
                        <Textarea
                          id="wf-node-expr"
                          rows={3}
                          className="font-mono text-xs"
                          value={String(selectedNode.data?.expression ?? '')}
                          onChange={(e) => updateSelectedNodeData({ expression: e.target.value })}
                        />
                      </div>
                    ) : null}

                    {nodeType === 'http' ? (
                      <>
                        <div className="space-y-1">
                          <label htmlFor="wf-node-method" className="font-medium text-ink">
                            HTTP 方法
                          </label>
                          <Select
                            id="wf-node-method"
                            value={String(selectedNode.data?.method ?? 'GET')}
                            onChange={(e) => updateSelectedNodeData({ method: e.target.value })}
                          >
                            <option value="GET">GET</option>
                            <option value="POST">POST</option>
                            <option value="PUT">PUT</option>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="wf-node-url" className="font-medium text-ink">
                            公网 URL
                          </label>
                          <Input
                            id="wf-node-url"
                            value={String(selectedNode.data?.url ?? '')}
                            onChange={(e) => updateSelectedNodeData({ url: e.target.value })}
                            placeholder="https://api.example.com/..."
                          />
                        </div>
                      </>
                    ) : null}

                    <div className="space-y-1">
                      <label htmlFor="wf-node-retry" className="font-medium text-ink">
                        最大重试次数（0–10）
                      </label>
                      <Input
                        id="wf-node-retry"
                        type="number"
                        min={0}
                        max={10}
                        value={Number(selectedNode.data?.maxRetries ?? 0)}
                        onChange={(e) =>
                          updateSelectedNodeData({
                            maxRetries: Math.min(10, Math.max(0, Number(e.target.value) || 0)),
                          })
                        }
                      />
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full text-danger hover:text-danger"
                      onClick={deleteSelectedNode}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除此节点
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-ink-muted">
                    点击画布中的任意节点以查看和编辑其属性参数。
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="runs">
          <DataTable
            columns={runColumns}
            data={runsQuery.data?.records ?? []}
            isLoading={runsQuery.isLoading}
            pagination={{
              page: runPage,
              size: 10,
              total: runsQuery.data?.total ?? 0,
              onPageChange: setRunPage,
            }}
          />
        </TabsContent>

        <TabsContent value="approvals">
          <DataTable
            columns={approvalColumns}
            data={approvalsQuery.data ?? []}
            isLoading={approvalsQuery.isLoading}
            emptyText="暂无待处理审批"
          />
        </TabsContent>
      </Tabs>

      {/* Run Steps Detail Modal */}
      <Dialog open={inspectRunId !== null} onOpenChange={(o) => !o && setInspectRunId(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>运行步骤明细（Run #{inspectRunId}）</DialogTitle>
          </DialogHeader>
          {runStepsQuery.isLoading ? (
            <div className="py-8 text-center text-sm text-ink-muted">正在加载步骤…</div>
          ) : (runStepsQuery.data?.length ?? 0) === 0 ? (
            <div className="py-8 text-center text-sm text-ink-muted">暂无步骤记录</div>
          ) : (
            <div className="space-y-2.5 max-h-[60vh] overflow-y-auto">
              {runStepsQuery.data!.map((step) => (
                <div
                  key={step.id}
                  className="rounded-xl border border-line bg-surface-sunken/50 p-3 text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-ink">
                      {step.nodeId} ({step.nodeType})
                    </span>
                    <div className="flex items-center gap-1.5">
                      {step.sideEffectStatus ? (
                        <Badge variant="warning">副作用: {step.sideEffectStatus}</Badge>
                      ) : null}
                      {step.attempt != null ? (
                        <Badge variant="outline">Attempt #{step.attempt}</Badge>
                      ) : null}
                      <Badge
                        variant={
                          step.status === 'SUCCEEDED' || step.status === 'SUCCESS'
                            ? 'success'
                            : step.status === 'FAILED'
                              ? 'danger'
                              : 'secondary'
                        }
                      >
                        {step.status}
                      </Badge>
                    </div>
                  </div>
                  {step.output ? (
                    <pre className="max-h-32 overflow-auto rounded bg-surface p-2 font-mono text-[11px] text-ink-muted">
                      {step.output}
                    </pre>
                  ) : null}
                  {step.errorMsg ? <p className="text-danger">{step.errorMsg}</p> : null}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
