import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  MiniMap,
  type Node,
  type NodeTypes,
  ReactFlow,
  useEdgesState,
  useNodesState,
} from '@xyflow/react'
import { listAgents } from '@/api/agent'
import { listModels } from '@/api/chat'
import { listKnowledgeBases } from '@/api/kb'
import {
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
  type Workflow,
  type WorkflowApproval,
  type WorkflowRunEvent,
  type WorkflowRunRecord,
} from '@/api/workflow'
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  InlineAlert,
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
  formatConditionBranchLabel,
  normalizeConditionBranch,
  normalizeWorkflowNodeType,
  parseWorkflowDefinition,
  serializeWorkflowDefinition,
  WORKFLOW_RF_NODE_TYPE,
  type WorkflowNodeKind,
} from '@/features/workflow/workflowDefinition'
import { subscribeWorkflowRunEvents } from '@/features/workflow/workflowEventStream'
import { formatTime, getErrorMessage } from '@/utils/format'
import '@xyflow/react/dist/style.css'
import { Check, Eye, Plus, RefreshCw, X, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

type WorkflowTab = 'editor' | 'runs' | 'approvals'

const NODE_TYPES: NodeTypes = {
  [WORKFLOW_RF_NODE_TYPE]: WorkflowNode,
}

const FIT_VIEW_OPTIONS = { padding: 0.2, maxZoom: 1 } as const
const PRO_OPTIONS = { hideAttribution: true } as const

function generateIdempotencyKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `wf-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function WorkflowPage() {
  const qc = useQueryClient()
  const [activeTab, setActiveTab] = useState<WorkflowTab>('editor')
  const [hasApprovalActivity, setHasApprovalActivity] = useState(false)

  const [selectedId, setSelectedId] = useState<number | undefined>()
  const [wfName, setWfName] = useState('')
  const [wfDesc, setWfDesc] = useState('')
  const [wfModel, setWfModel] = useState('')
  const [wfEnabled, setWfEnabled] = useState(1)
  const [definitionParseError, setDefinitionParseError] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false)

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

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])

  const onConnect = useCallback(
    (connection: Parameters<typeof addEdge>[0]) => {
      const sourceNode = nodes.find((n) => n.id === connection.source)
      const sourceType = normalizeWorkflowNodeType(sourceNode?.data?.nodeType)
      if (sourceType !== 'condition' && sourceType !== 'switch') {
        const hasOutgoing = edges.some((e) => e.source === connection.source)
        if (hasOutgoing) {
          toast.warning('普通节点最多允许一条出边，请使用条件节点进行分支')
          return
        }
        setEdges((eds) => addEdge(connection, eds))
        return
      }
      if (sourceType === 'condition') {
        const branch = normalizeConditionBranch(connection.sourceHandle || 'true')
        if (
          edges.some(
            (e) =>
              e.source === connection.source &&
              (e.sourceHandle === branch ||
                (e.data as Record<string, unknown> | undefined)?.branch === branch),
          )
        ) {
          toast.warning(`条件分支 ${branch} 已连接，请先删除原有连线`)
          return
        }
        const edge: Edge = {
          id: `e-${connection.source}-${branch}-${connection.target}-${Date.now().toString(36)}`,
          source: connection.source,
          target: connection.target,
          sourceHandle: branch,
          targetHandle: connection.targetHandle,
          label: formatConditionBranchLabel(branch),
          data: { branch },
        }
        setEdges((eds) => addEdge(edge, eds))
        return
      }
      setEdges((eds) => addEdge(connection, eds))
    },
    [edges, nodes, setEdges],
  )

  useEffect(() => () => streamAbortRef.current?.abort(), [])

  const workflowsQuery = useQuery({ queryKey: ['workflows'], queryFn: listWorkflows })
  const runsQuery = useQuery({
    queryKey: ['workflow-runs', runPage],
    queryFn: () => pageWorkflowRuns(runPage, 10),
    enabled: activeTab === 'runs',
  })
  const approvalsQuery = useQuery({
    queryKey: ['workflow-approvals'],
    queryFn: () => listWorkflowApprovals('PENDING'),
    enabled: activeTab === 'approvals' || hasApprovalActivity,
  })
  const runStepsQuery = useQuery({
    queryKey: ['workflow-run-steps', inspectRunId],
    queryFn: () => listWorkflowRunSteps(inspectRunId!),
    enabled: inspectRunId !== null,
  })
  const modelsQuery = useQuery({
    queryKey: ['models'],
    queryFn: listModels,
    enabled: activeTab === 'editor',
  })
  const kbsQuery = useQuery({
    queryKey: ['knowledge-bases'],
    queryFn: listKnowledgeBases,
    enabled: activeTab === 'editor',
  })
  const agentsQuery = useQuery({
    queryKey: ['agents'],
    queryFn: listAgents,
    enabled: activeTab === 'editor',
  })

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

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  )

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
    setMobileInspectorOpen(false)
  }

  function loadWorkflow(wf: Workflow) {
    setSelectedId(wf.id)
    setWfName(wf.name)
    setWfDesc(wf.description || '')
    setWfModel(wf.model || '')
    setWfEnabled(wf.enabled ?? 1)
    setSelectedNodeId(null)
    setMobileInspectorOpen(false)
    const {
      nodes: nextNodes,
      edges: nextEdges,
      parseError,
    } = parseWorkflowDefinition(wf.definition)
    setDefinitionParseError(parseError ?? null)
    setNodes(nextNodes)
    setEdges(nextEdges)
  }

  function startNewWorkflow() {
    setActiveTab('editor')
    setSelectedId(undefined)
    setWfName('新建工作流')
    setWfDesc('')
    setWfModel('')
    setWfEnabled(1)
    setDefinitionParseError(null)
    setSelectedNodeId(null)
    setMobileInspectorOpen(false)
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
    setMobileInspectorOpen(true)
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (definitionParseError) {
        throw new Error(definitionParseError)
      }
      const payload: Workflow = {
        ...(selectedId ? { id: selectedId } : {}),
        name: wfName.trim() || '未命名工作流',
        description: wfDesc.trim(),
        definition: serializeWorkflowDefinition(nodes, edges),
        model: wfModel,
        enabled: wfEnabled,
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
  })

  const deleteMutation = useMutation({
    mutationFn: deleteWorkflow,
    onSuccess: (_, id) => {
      setPendingDeleteWorkflow(null)
      if (selectedId === id) {
        setSelectedId(undefined)
        setWfName('')
        setWfDesc('')
        setWfModel('')
        setWfEnabled(1)
        setDefinitionParseError(null)
        setNodes([])
        setEdges([])
        setSelectedNodeId(null)
        setMobileInspectorOpen(false)
      }
      toast.success('工作流已删除')
      void qc.invalidateQueries({ queryKey: ['workflows'] })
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

      subscribeWorkflowRunEvents({
        runId: accepted.runId,
        eventsUrl: accepted.eventsUrl,
        signal: ctrl.signal,
        onEvent: (evt) => {
          if (streamAbortRef.current !== ctrl) return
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
            setHasApprovalActivity(true)
            void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
            void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
          }
        },
        onTerminal: () => {
          if (streamAbortRef.current !== ctrl) return
          void qc.invalidateQueries({ queryKey: ['workflow-runs'] })
          void qc.invalidateQueries({ queryKey: ['workflow-approvals'] })
        },
        onError: (err) => {
          if (streamAbortRef.current !== ctrl) return
          toast.error(getErrorMessage(err, '事件流连接异常'))
        },
      })
    } catch {
      // Axios request interceptor already renders a single localized error toast.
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
  })

  const { mutate: mutateApproval, isPending: isApprovalPending } = approveMutation
  const handleApproveItem = useCallback(
    (id: number) => {
      mutateApproval({ id, approve: true })
    },
    [mutateApproval],
  )

  const runColumns = useMemo<ColumnDef<WorkflowRunRecord>[]>(
    () => [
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
          <span className="whitespace-nowrap text-xs text-ink-muted tabular-nums">
            {formatTime(row.original.createTime)}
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
                className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:text-danger"
                onClick={() => setPendingCancelRunId(row.original.id)}
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                取消
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [workflowNameMap],
  )

  const approvalColumns = useMemo<ColumnDef<WorkflowApproval>[]>(
    () => [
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
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink">{row.original.nodeId}</span>
        ),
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
          <span className="whitespace-nowrap text-xs text-ink-muted tabular-nums">
            {formatTime(row.original.createTime)}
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
              variant="outline"
              size="xs"
              disabled={isApprovalPending}
              onClick={() => handleApproveItem(row.original.id)}
            >
              <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
              通过
            </Button>
            <Button
              variant="destructive-outline"
              size="xs"
              disabled={isApprovalPending}
              onClick={() => setPendingRejectApproval(row.original)}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              拒绝
            </Button>
          </div>
        ),
      },
    ],
    [handleApproveItem, isApprovalPending],
  )

  const pendingApprovalCount = approvalsQuery.data?.length
  const modelsError = modelsQuery.isError
    ? getErrorMessage(modelsQuery.error, '模型列表加载失败')
    : null
  const kbsError = kbsQuery.isError ? getErrorMessage(kbsQuery.error, '知识库列表加载失败') : null
  const agentsError = agentsQuery.isError
    ? getErrorMessage(agentsQuery.error, 'Agent 列表加载失败')
    : null

  return (
    <div className="flex h-full min-h-[calc(100vh-48px)] flex-col bg-canvas">
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          const next = value as WorkflowTab
          setActiveTab(next)
          if (next === 'approvals') setHasApprovalActivity(true)
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        {/* Consolidated 48px Single-Line Studio Header */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4">
          <div className="flex min-w-0 items-center gap-4">
            <h1 className="shrink-0 whitespace-nowrap text-base font-semibold tracking-tight text-ink">
              工作流编排
            </h1>
            <TabsList variant="underline" className="min-w-0 overflow-x-auto border-b-0">
              <TabsTrigger value="editor" className="shrink-0 whitespace-nowrap">
                画布编排
              </TabsTrigger>
              <TabsTrigger value="runs" className="shrink-0 whitespace-nowrap">
                运行记录
              </TabsTrigger>
              <TabsTrigger value="approvals" className="shrink-0 whitespace-nowrap tabular-nums">
                待审批
                {pendingApprovalCount != null ? (
                  pendingApprovalCount > 0 ? (
                    <Badge
                      variant="warning"
                      className="ml-0.5 px-1.5 py-0 text-[10px] tabular-nums"
                    >
                      {pendingApprovalCount}
                    </Badge>
                  ) : (
                    <span className="text-ink-muted">(0)</span>
                  )
                ) : null}
              </TabsTrigger>
            </TabsList>
          </div>

          <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={startNewWorkflow}>
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            新建工作流
          </Button>
        </div>

        {/* Canvas Editor Tab — Full-Bleed 3-Pane Studio */}
        <TabsContent
          value="editor"
          className="mt-0 flex min-h-0 flex-1 flex-row data-[state=inactive]:hidden"
        >
          <WorkflowSidebar
            workflows={workflowsQuery.data ?? []}
            selectedId={selectedId}
            isLoading={workflowsQuery.isLoading}
            isError={workflowsQuery.isError}
            errorMessage={
              workflowsQuery.isError
                ? getErrorMessage(workflowsQuery.error, '加载工作流失败')
                : null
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
              hasSelectedNode={selectedNode !== null}
              onOpenMobileInspector={() => setMobileInspectorOpen(true)}
              onSave={() => saveMutation.mutate()}
              isSaving={saveMutation.isPending}
              canRun={Boolean(selectedId)}
              onOpenRunDialog={() => setRunDialogOpen(true)}
              onAddNode={addNode}
              nodeCount={nodes.length}
              edgeCount={edges.length}
            />

            {definitionParseError ? (
              <div className="shrink-0 border-b border-line px-3 py-2">
                <InlineAlert variant="warning" title="工作流定义无法无损解析">
                  {definitionParseError}
                </InlineAlert>
              </div>
            ) : null}

            <div className="relative min-h-[420px] flex-1 bg-canvas lg:min-h-0">
              <WorkflowLookupContext.Provider value={lookupValue}>
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={NODE_TYPES}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onNodeClick={(_, node) => {
                    setSelectedNodeId(node.id)
                    setMobileInspectorOpen(true)
                  }}
                  onPaneClick={() => {
                    setSelectedNodeId(null)
                    setMobileInspectorOpen(false)
                  }}
                  proOptions={PRO_OPTIONS}
                  fitView
                  fitViewOptions={FIT_VIEW_OPTIONS}
                >
                  <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
                  <Controls />
                  <MiniMap
                    zoomable
                    pannable
                    nodeColor="var(--c-line-strong)"
                    maskColor="var(--xy-minimap-mask-background-color)"
                    className="!hidden md:!block"
                  />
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
            mobileOpen={mobileInspectorOpen}
            onMobileOpenChange={setMobileInspectorOpen}
            models={modelsQuery.data ?? []}
            modelsError={modelsError}
            onRetryModels={() => void modelsQuery.refetch()}
            knowledgeBases={kbsQuery.data ?? []}
            kbsError={kbsError}
            onRetryKbs={() => void kbsQuery.refetch()}
            agents={agentsQuery.data ?? []}
            agentsError={agentsError}
            onRetryAgents={() => void agentsQuery.refetch()}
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
              error={
                runsQuery.isError ? getErrorMessage(runsQuery.error, '加载运行记录失败') : null
              }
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
                  当前共有 {pendingApprovalCount ?? 0} 条待审批任务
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
              error={
                approvalsQuery.isError
                  ? getErrorMessage(approvalsQuery.error, '加载待审批列表失败')
                  : null
              }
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
        errorMessage={
          runStepsQuery.isError ? getErrorMessage(runStepsQuery.error, '加载运行步骤失败') : null
        }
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
