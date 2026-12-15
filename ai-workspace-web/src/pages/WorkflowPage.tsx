import { listAgents } from '@/api/agent'
import { listModels } from '@/api/chat'
import { listKnowledgeBases } from '@/api/kb'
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
  ConfirmDialog,
  DataTable,
  PageShell,
  PageToolbar,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  toast,
} from '@/components/ui'
import { WorkflowInspector } from '@/features/workflow/WorkflowInspector'
import { WorkflowLiveEventsPanel } from '@/features/workflow/WorkflowLiveEventsPanel'
import { WorkflowLookupContext } from '@/features/workflow/WorkflowLookupContext'
import { WorkflowNode } from '@/features/workflow/WorkflowNode'
import { WorkflowRunDialog } from '@/features/workflow/WorkflowRunDialog'
import { WorkflowRunStepsDialog } from '@/features/workflow/WorkflowRunStepsDialog'
import { WorkflowSidebar } from '@/features/workflow/WorkflowSidebar'
import { WorkflowToolbar } from '@/features/workflow/WorkflowToolbar'
import {
  WORKFLOW_RF_NODE_TYPE,
  type WorkflowNodeKind,
  parseWorkflowDefinition,
  serializeWorkflowDefinition,
} from '@/features/workflow/workflowDefinition'
import { localizeRequestError } from '@/locales/zh-CN'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import {
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  MiniMap,
  type Node,
  type NodeTypes,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Check, Eye, Plus, RefreshCw, X, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const NODE_TYPES: NodeTypes = {
  [WORKFLOW_RF_NODE_TYPE]: WorkflowNode,
}

function generateIdempotencyKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `wf-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function WorkflowPage() {
  const qc = useQueryClient()
  const [selectedId, setSelectedId] = useState<number | undefined>()
  const [wfName, setWfName] = useState('')
  const [wfDesc, setWfDesc] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  const [runDialogOpen, setRunDialogOpen] = useState(false)
  const [runInput, setRunInput] = useState('')
  const [runUseMemory, setRunUseMemory] = useState(false)
  const [isStartingRun, setIsStartingRun] = useState(false)

  const [runPage, setRunPage] = useState(1)
  const [liveEvents, setLiveEvents] = useState<WorkflowRunEvent[]>([])
  const [activeRunId, setActiveRunId] = useState<number | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [inspectRunId, setInspectRunId] = useState<number | null>(null)

  const [pendingDeleteWorkflow, setPendingDeleteWorkflow] = useState<Workflow | null>(null)
  const [pendingCancelRunId, setPendingCancelRunId] = useState<number | null>(null)
  const [pendingRejectApproval, setPendingRejectApproval] = useState<WorkflowApproval | null>(null)

  const streamAbortRef = useRef<AbortController | null>(null)
  const startingRunRef = useRef(false)
  const pendingRunKeyRef = useRef<{
    workflowId: number
    input: string
    useMemory: boolean
    key: string
  } | null>(null)
  const lastEventIdRef = useRef<number | undefined>(undefined)
  const seenEventIdsRef = useRef<Set<string>>(new Set())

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
  const modelsQuery = useQuery({ queryKey: ['models'], queryFn: listModels })
  const kbsQuery = useQuery({ queryKey: ['knowledge-bases'], queryFn: listKnowledgeBases })
  const agentsQuery = useQuery({ queryKey: ['agents'], queryFn: listAgents })

  const workflowNameMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const wf of workflowsQuery.data ?? []) {
      if (wf.id != null) map.set(wf.id, wf.name)
    }
    return map
  }, [workflowsQuery.data])

  const lookupValue = useMemo(() => {
    const kbNames = new Map<number, string>()
    for (const kb of kbsQuery.data ?? []) {
      kbNames.set(kb.id, kb.kbName)
    }
    const agentNames = new Map<number, string>()
    for (const agent of agentsQuery.data ?? []) {
      if (agent.id != null) agentNames.set(agent.id, agent.name)
    }
    return { kbNames, agentNames }
  }, [kbsQuery.data, agentsQuery.data])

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
    const { nodes: nextNodes, edges: nextEdges } = parseWorkflowDefinition(wf.definition)
    setNodes(nextNodes)
    setEdges(nextEdges)
  }

  function startNewWorkflow() {
    setSelectedId(undefined)
    setWfName('新建工作流')
    setWfDesc('')
    setSelectedNodeId(null)
    const { nodes: nextNodes, edges: nextEdges } = parseWorkflowDefinition()
    setNodes(nextNodes)
    setEdges(nextEdges)
  }

  function addNode(nodeType: WorkflowNodeKind, label: string) {
    const id = `${nodeType}-${Date.now().toString(36)}`
    setNodes((prev) => {
      const col = prev.length % 3
      const row = Math.floor(prev.length / 3) % 2
      return [
        ...prev,
        {
          id,
          type: WORKFLOW_RF_NODE_TYPE,
          position: { x: 80 + col * 240, y: 40 + row * 120 + col * 16 },
          data: { label, nodeType, maxRetries: 0 },
        },
      ]
    })
    setSelectedNodeId(id)
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: Workflow = {
        ...(selectedId ? { id: selectedId } : {}),
        name: wfName.trim() || '未命名工作流',
        description: wfDesc.trim(),
        definition: serializeWorkflowDefinition(nodes, edges),
        enabled: 1,
      }
      if (selectedId) {
        await updateWorkflow(payload)
        return selectedId
      }
      const created = (await addWorkflow(payload)) as unknown as Workflow | number | undefined
      if (typeof created === 'number') return created
      if (created && typeof created === 'object' && typeof created.id === 'number') {
        return created.id
      }
      return undefined
    },
    onSuccess: (savedId) => {
      if (savedId && !selectedId) setSelectedId(savedId)
      toast.success('工作流已保存')
      void qc.invalidateQueries({ queryKey: ['workflows'] })
    },
    onError: (err) => {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '保存工作流失败'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteWorkflow,
    onSuccess: (_, id) => {
      setPendingDeleteWorkflow(null)
      if (selectedId === id) {
        setSelectedId(undefined)
        setWfName('')
        setWfDesc('')
        setNodes([])
        setEdges([])
        setSelectedNodeId(null)
      }
      toast.success('工作流已删除')
      void qc.invalidateQueries({ queryKey: ['workflows'] })
    },
    onError: (err) => {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '删除工作流失败'))
    },
  })

  async function handleRunWorkflow() {
    if (isStartingRun || startingRunRef.current) return
    if (!selectedId) {
      toast.warning('请先保存或选择一个工作流')
      return
    }
    const cached = pendingRunKeyRef.current
    const key =
      cached &&
      cached.workflowId === selectedId &&
      cached.input === runInput &&
      cached.useMemory === runUseMemory
        ? cached.key
        : generateIdempotencyKey()
    pendingRunKeyRef.current = {
      workflowId: selectedId,
      input: runInput,
      useMemory: runUseMemory,
      key,
    }

    startingRunRef.current = true
    setIsStartingRun(true)
    try {
      const accepted = await runWorkflow(selectedId, runInput, runUseMemory, key)
      pendingRunKeyRef.current = null
      toast.success(`已受理运行 Run #${accepted.runId}`)
      setRunDialogOpen(false)
      setActiveRunId(accepted.runId)
      setLiveEvents([])
      void qc.invalidateQueries({ queryKey: ['workflow-runs'] })

      streamAbortRef.current?.abort()
      const ctrl = new AbortController()
      streamAbortRef.current = ctrl
      lastEventIdRef.current = undefined
      seenEventIdsRef.current = new Set()

      void streamEventSSE(accepted.eventsUrl || `/api/workflow/run/${accepted.runId}/events`, {
        lastEventId: lastEventIdRef.current,
        signal: ctrl.signal,
        onEvent: (frame) => {
          if (streamAbortRef.current !== ctrl) return
          if (frame.id) {
            if (seenEventIdsRef.current.has(frame.id)) return
            seenEventIdsRef.current.add(frame.id)
            const numericId = Number(frame.id)
            if (Number.isFinite(numericId)) {
              lastEventIdRef.current = numericId
            }
          }
          try {
            const evt = JSON.parse(frame.data) as WorkflowRunEvent
            setLiveEvents((prev) => {
              if (
                evt.sequence != null &&
                prev.some((item) => item.runId === evt.runId && item.sequence === evt.sequence)
              ) {
                return prev
              }
              return [...prev, evt]
            })
            const normalizedStatus = (evt.status ?? '').toUpperCase()
            const normalizedType = (evt.type ?? '').toUpperCase()
            if (
              normalizedStatus === 'APPROVAL_REQUIRED' ||
              normalizedType === 'APPROVAL_REQUIRED' ||
              normalizedStatus === 'WAITING_APPROVAL'
            ) {
              void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
              void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
            } else if (evt.status && isWorkflowTerminal(evt.status)) {
              void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
              void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
            }
          } catch {
            // ignore non-JSON heartbeat
          }
        },
        onDone: () => {
          if (streamAbortRef.current !== ctrl) return
          void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
          void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
        },
        onError: (err) => {
          if (streamAbortRef.current !== ctrl) return
          toast.error(localizeRequestError(err))
        },
      })
    } catch (err) {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '启动工作流失败'))
    } finally {
      startingRunRef.current = false
      setIsStartingRun(false)
    }
  }

  const cancelMutation = useMutation({
    mutationFn: cancelWorkflowRun,
    onSuccess: () => {
      setPendingCancelRunId(null)
      toast.success('已请求取消运行')
      void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
      void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
    },
    onError: (err) => {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '取消运行失败'))
    },
  })

  const approveMutation = useMutation({
    mutationFn: ({ id, approve }: { id: number; approve: boolean }) =>
      approve ? approveWorkflowApproval(id) : rejectWorkflowApproval(id),
    onSuccess: (_, variables) => {
      if (!variables.approve) setPendingRejectApproval(null)
      toast.success(variables.approve ? '审批已通过' : '审批已拒绝')
      void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
      void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
    },
    onError: (err) => {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '提交审批决定失败'))
    },
  })

  const runColumns: ColumnDef<WorkflowRunRecord>[] = [
    {
      accessorKey: 'id',
      header: 'Run ID',
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums">#{row.original.id}</span>
      ),
    },
    {
      accessorKey: 'workflowId',
      header: '工作流',
      cell: ({ row }) => {
        const name = workflowNameMap.get(row.original.workflowId)
        return (
          <div className="flex items-center gap-1.5">
            {name ? <span className="font-medium text-ink">{name}</span> : null}
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              #{row.original.workflowId}
            </span>
          </div>
        )
      },
    },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      accessorKey: 'currentNodeId',
      header: '当前节点',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-ink-secondary">
          {row.original.currentNodeId || '—'}
        </span>
      ),
    },
    {
      accessorKey: 'createTime',
      header: '创建时间',
      cell: ({ row }) => (
        <span className="text-xs text-ink-muted tabular-nums">
          {row.original.createTime || '—'}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="xs" onClick={() => setInspectRunId(row.original.id)}>
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            步骤
          </Button>
          {!isWorkflowTerminal(row.original.status) ? (
            <Button
              variant="ghost"
              size="xs"
              className="text-danger hover:bg-danger-bg hover:text-danger"
              onClick={() => setPendingCancelRunId(row.original.id)}
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              取消
            </Button>
          ) : null}
        </div>
      ),
    },
  ]

  const approvalColumns: ColumnDef<WorkflowApproval>[] = [
    {
      accessorKey: 'id',
      header: '审批 ID',
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums">#{row.original.id}</span>
      ),
    },
    {
      accessorKey: 'runId',
      header: 'Run ID',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-ink-secondary tabular-nums">
          #{row.original.runId}
        </span>
      ),
    },
    {
      accessorKey: 'nodeId',
      header: '节点',
      cell: ({ row }) => <span className="font-mono text-xs text-ink">{row.original.nodeId}</span>,
    },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      accessorKey: 'createTime',
      header: '创建时间',
      cell: ({ row }) => (
        <span className="text-xs text-ink-muted tabular-nums">
          {row.original.createTime || '—'}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            disabled={approveMutation.isPending}
            onClick={() => approveMutation.mutate({ id: row.original.id, approve: true })}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            通过
          </Button>
          <Button
            variant="destructive-outline"
            size="xs"
            disabled={approveMutation.isPending}
            onClick={() => setPendingRejectApproval(row.original)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            拒绝
          </Button>
        </div>
      ),
    },
  ]

  const pendingApprovalCount = approvalsQuery.data?.length ?? 0

  return (
    <div className="flex h-full min-h-[calc(100vh-48px)] flex-col bg-canvas">
      <Tabs defaultValue="editor" className="flex min-h-0 flex-1 flex-col">
        {/* Compact Full-Bleed Studio Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2">
          <div className="flex flex-wrap items-center gap-4">
            <h1 className="text-base font-semibold tracking-tight text-ink">工作流编排</h1>
            <TabsList variant="underline" className="border-b-0">
              <TabsTrigger value="editor">画布编排</TabsTrigger>
              <TabsTrigger value="runs">运行记录</TabsTrigger>
              <TabsTrigger value="approvals" className="tabular-nums">
                待审批
                {pendingApprovalCount > 0 ? (
                  <Badge variant="warning" className="ml-0.5 px-1.5 py-0 text-[10px] tabular-nums">
                    {pendingApprovalCount}
                  </Badge>
                ) : (
                  <span className="text-ink-muted">(0)</span>
                )}
              </TabsTrigger>
            </TabsList>
          </div>

          <Button size="sm" onClick={startNewWorkflow}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            新建工作流
          </Button>
        </div>

        {/* Canvas Editor Tab — Full-Bleed 3-Pane Studio */}
        <TabsContent
          value="editor"
          className="mt-0 flex min-h-0 flex-1 flex-col lg:flex-row data-[state=inactive]:hidden"
        >
          <WorkflowSidebar
            workflows={workflowsQuery.data ?? []}
            selectedId={selectedId}
            isLoading={workflowsQuery.isLoading}
            isError={workflowsQuery.isError}
            errorMessage={
              workflowsQuery.error instanceof Error ? workflowsQuery.error.message : null
            }
            desktopOpen={sidebarOpen}
            mobileOpen={mobileSidebarOpen}
            onMobileOpenChange={setMobileSidebarOpen}
            onRetry={() => void workflowsQuery.refetch()}
            onSelect={loadWorkflow}
            onRequestDelete={setPendingDeleteWorkflow}
          />

          <div className="flex min-h-[480px] min-w-0 flex-1 flex-col">
            <WorkflowToolbar
              wfName={wfName}
              wfDesc={wfDesc}
              onWfNameChange={setWfName}
              onWfDescChange={setWfDesc}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
              onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
              onSave={() => saveMutation.mutate()}
              isSaving={saveMutation.isPending}
              canRun={Boolean(selectedId)}
              onOpenRunDialog={() => setRunDialogOpen(true)}
              onAddNode={addNode}
              nodeCount={nodes.length}
              edgeCount={edges.length}
            />

            <div className="relative min-h-[420px] flex-1 bg-canvas lg:min-h-0">
              <WorkflowLookupContext.Provider value={lookupValue}>
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={NODE_TYPES}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onNodeClick={(_, node) => setSelectedNodeId(node.id)}
                  onPaneClick={() => setSelectedNodeId(null)}
                  fitView
                >
                  <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
                  <Controls />
                  <MiniMap zoomable pannable className="!hidden md:!block" />
                </ReactFlow>
              </WorkflowLookupContext.Provider>
            </div>

            {activeRunId !== null ? (
              <WorkflowLiveEventsPanel
                runId={activeRunId}
                events={liveEvents}
                onInspectSteps={() => setInspectRunId(activeRunId)}
                onClose={() => {
                  streamAbortRef.current?.abort()
                  setActiveRunId(null)
                }}
              />
            ) : null}
          </div>

          <WorkflowInspector
            selectedNode={selectedNode}
            models={modelsQuery.data ?? []}
            knowledgeBases={kbsQuery.data ?? []}
            agents={agentsQuery.data ?? []}
            onUpdateNodeData={updateSelectedNodeData}
            onDeleteNode={deleteSelectedNode}
          />
        </TabsContent>

        {/* Runs History Tab */}
        <TabsContent
          value="runs"
          className="mt-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
        >
          <PageShell width="wide">
            <PageToolbar
              left={
                <span className="text-xs text-ink-muted tabular-nums">
                  共 {(runsQuery.data?.total ?? 0).toLocaleString()} 条持久化运行记录
                </span>
              }
              right={
                <Tooltip content="刷新运行记录" side="left">
                  <span className="inline-flex">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={runsQuery.isFetching}
                      onClick={() => void runsQuery.refetch()}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${runsQuery.isFetching ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      刷新
                    </Button>
                  </span>
                </Tooltip>
              }
            />

            <DataTable
              columns={runColumns}
              data={runsQuery.data?.records ?? []}
              isLoading={runsQuery.isLoading}
              isError={runsQuery.isError}
              error={runsQuery.error instanceof Error ? runsQuery.error.message : null}
              onRetry={() => void runsQuery.refetch()}
              emptyTitle="暂无运行记录"
              emptyDescription="在画布中保存工作流并点击「异步运行」后，执行记录将在此展示"
              pagination={{
                page: runPage,
                size: 10,
                total: runsQuery.data?.total ?? 0,
                onPageChange: setRunPage,
              }}
            />
          </PageShell>
        </TabsContent>

        {/* Approvals Tab */}
        <TabsContent
          value="approvals"
          className="mt-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
        >
          <PageShell width="wide">
            <PageToolbar
              left={
                <span className="text-xs text-ink-muted tabular-nums">
                  当前共有 {pendingApprovalCount} 条待审批任务
                </span>
              }
              right={
                <Tooltip content="刷新待审批列表" side="left">
                  <span className="inline-flex">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={approvalsQuery.isFetching}
                      onClick={() => void approvalsQuery.refetch()}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${approvalsQuery.isFetching ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      刷新
                    </Button>
                  </span>
                </Tooltip>
              }
            />

            <DataTable
              columns={approvalColumns}
              data={approvalsQuery.data ?? []}
              isLoading={approvalsQuery.isLoading}
              isError={approvalsQuery.isError}
              error={approvalsQuery.error instanceof Error ? approvalsQuery.error.message : null}
              onRetry={() => void approvalsQuery.refetch()}
              emptyTitle="暂无待处理审批"
              emptyDescription="当工作流运行至人工审批节点时，待确认任务将在此展示"
            />
          </PageShell>
        </TabsContent>
      </Tabs>

      {/* Run Launch Dialog */}
      <WorkflowRunDialog
        open={runDialogOpen}
        onOpenChange={setRunDialogOpen}
        workflowName={wfName}
        runInput={runInput}
        onRunInputChange={setRunInput}
        useMemory={runUseMemory}
        onUseMemoryChange={setRunUseMemory}
        isSubmitting={isStartingRun}
        onSubmit={() => void handleRunWorkflow()}
      />

      {/* Run Steps Detail Modal */}
      <WorkflowRunStepsDialog
        runId={inspectRunId}
        onClose={() => setInspectRunId(null)}
        steps={runStepsQuery.data ?? []}
        isLoading={runStepsQuery.isLoading}
        isError={runStepsQuery.isError}
        errorMessage={runStepsQuery.error instanceof Error ? runStepsQuery.error.message : null}
        onRetry={() => void runStepsQuery.refetch()}
      />

      {/* Confirm Delete Workflow */}
      <ConfirmDialog
        open={pendingDeleteWorkflow !== null}
        onOpenChange={(open) => !open && setPendingDeleteWorkflow(null)}
        title="删除工作流"
        description={`确认删除工作流「${pendingDeleteWorkflow?.name ?? ''}」？删除后将无法继续编辑或发起新运行。`}
        confirmText="确认删除"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (pendingDeleteWorkflow?.id) deleteMutation.mutate(pendingDeleteWorkflow.id)
        }}
      />

      {/* Confirm Cancel Run */}
      <ConfirmDialog
        open={pendingCancelRunId !== null}
        onOpenChange={(open) => !open && setPendingCancelRunId(null)}
        title="取消工作流运行"
        description={`确认取消 Run #${pendingCancelRunId ?? ''}？已提交的外部副作用不会自动回滚。`}
        confirmText="确认取消"
        loading={cancelMutation.isPending}
        onConfirm={() => {
          if (pendingCancelRunId !== null) cancelMutation.mutate(pendingCancelRunId)
        }}
      />

      {/* Confirm Reject Approval */}
      <ConfirmDialog
        open={pendingRejectApproval !== null}
        onOpenChange={(open) => !open && setPendingRejectApproval(null)}
        title="拒绝审批任务"
        description={`确认拒绝审批 #${pendingRejectApproval?.id ?? ''}（Run #${pendingRejectApproval?.runId ?? ''}，节点 ${pendingRejectApproval?.nodeId ?? ''}）？拒绝后流程将终止。`}
        confirmText="确认拒绝"
        loading={approveMutation.isPending}
        onConfirm={() => {
          if (pendingRejectApproval) {
            approveMutation.mutate({ id: pendingRejectApproval.id, approve: false })
          }
        }}
      />
    </div>
  )
}
