import {
  type Agent,
  type AgentStep,
  type AgentTeam,
  type AgentTeamRunResult,
  addAgent,
  addAgentTeam,
  deleteAgent,
  deleteAgentTeam,
  listAgents,
  pageAgentTeams,
  runAgentStream,
  runAgentTeam,
  updateAgent,
  updateAgentTeam,
} from '@/api/agent'
import { listModels } from '@/api/chat'
import { MarkdownView } from '@/components/MarkdownView'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  FormField,
  InlineAlert,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  Select,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SkeletonCards,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  toast,
} from '@/components/ui'
import { localizeRequestError } from '@/locales/zh-CN'
import type { TokenUsage } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  Loader2,
  Pencil,
  Play,
  Plus,
  Search,
  Square,
  Terminal,
  Trash2,
  Users,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

const ROUTING_MODE_LABELS: Record<string, string> = {
  supervisor: '主管调度',
  sequential: '顺序协作',
  round_robin: '轮询协作',
}

function localizeRoutingMode(mode?: string): string {
  if (!mode) return '主管调度'
  return ROUTING_MODE_LABELS[mode] ?? mode
}

function localizeStepType(type?: string): string {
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

interface ParsedTeamConfig {
  rawConfig: Record<string, unknown>
  memberEntriesById: Map<number, unknown>
  agents: number[]
  maxSteps: number
  stopCondition: string
}

function parseTeamConfig(raw: AgentTeam['config']): ParsedTeamConfig {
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

function isTeamRunSucceeded(res: AgentTeamRunResult): boolean {
  const normalized = (res.status ?? '').toUpperCase()
  return (normalized === 'SUCCESS' || normalized === 'SUCCEEDED') && !res.errorMsg
}

function hasVisibleStepOutput(output?: string | null): boolean {
  if (!output) return false
  const trimmed = output.trim()
  return Boolean(trimmed) && trimmed !== 'null' && trimmed !== '{}'
}

export function AgentPage() {
  const qc = useQueryClient()
  const [activeTab, setActiveTab] = useState('agents')

  // Search filters
  const [agentKeyword, setAgentKeyword] = useState('')
  const [teamKeyword, setTeamKeyword] = useState('')

  // Single Agent CRUD dialog state
  const [agentDialogOpen, setAgentDialogOpen] = useState(false)
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null)
  const [agentForm, setAgentForm] = useState({
    name: '',
    description: '',
    model: '',
    systemPrompt: '',
  })
  const [agentFormError, setAgentFormError] = useState<string | null>(null)
  const [pendingDeleteAgent, setPendingDeleteAgent] = useState<Agent | null>(null)

  // Single Agent Slide-Over Debug Drawer state
  const [runningAgent, setRunningAgent] = useState<Agent | null>(null)
  const [runInput, setRunInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [steps, setSteps] = useState<AgentStep[]>([])
  const [answer, setAnswer] = useState('')
  const [agentRunError, setAgentRunError] = useState<string | null>(null)
  const [agentRunStatus, setAgentRunStatus] = useState<'IDLE' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'>(
    'IDLE',
  )
  const [agentUsage, setAgentUsage] = useState<TokenUsage | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Team CRUD dialog state
  const [teamDialogOpen, setTeamDialogOpen] = useState(false)
  const [editingTeam, setEditingTeam] = useState<AgentTeam | null>(null)
  const [teamForm, setTeamForm] = useState({
    name: '',
    description: '',
    routingMode: 'supervisor',
    maxSteps: 20,
    agentIds: [] as number[],
  })
  const [teamFormError, setTeamFormError] = useState<string | null>(null)
  const [pendingDeleteTeam, setPendingDeleteTeam] = useState<AgentTeam | null>(null)

  // Team Run Slide-Over Drawer state
  const [runningTeam, setRunningTeam] = useState<AgentTeam | null>(null)
  const [runningTeamId, setRunningTeamId] = useState<number | null>(null)
  const [teamInput, setTeamInput] = useState('')
  const [teamResult, setTeamResult] = useState<AgentTeamRunResult | null>(null)
  const [teamRunRequestError, setTeamRunRequestError] = useState<string | null>(null)
  const activeTeamRunRef = useRef<{ teamId: number; seq: number } | null>(null)
  const runningTeamIdRef = useRef<number | null>(null)
  const teamRunSeqRef = useRef(0)

  useEffect(() => () => abortRef.current?.abort(), [])

  const agentsQuery = useQuery({ queryKey: ['agents'], queryFn: listAgents })
  const modelsQuery = useQuery({ queryKey: ['models'], queryFn: listModels })
  const teamsQuery = useQuery({
    queryKey: ['agent-teams'],
    queryFn: () => pageAgentTeams({ page: 1, size: 50 }),
  })

  const enabledModels = useMemo(
    () => (modelsQuery.data ?? []).filter((m) => m.enabled === 1),
    [modelsQuery.data],
  )
  const hasCustomAgentModel =
    Boolean(agentForm.model) && !enabledModels.some((m) => m.modelName === agentForm.model)

  const agentNameMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const a of agentsQuery.data ?? []) {
      if (a.id != null) map.set(a.id, a.name)
    }
    return map
  }, [agentsQuery.data])

  const missingTeamAgentIds = useMemo(
    () => teamForm.agentIds.filter((id) => !agentNameMap.has(id)),
    [teamForm.agentIds, agentNameMap],
  )

  const filteredAgents = useMemo(() => {
    const kw = agentKeyword.trim().toLowerCase()
    const list = agentsQuery.data ?? []
    if (!kw) return list
    return list.filter(
      (a) =>
        a.name.toLowerCase().includes(kw) ||
        (a.description ?? '').toLowerCase().includes(kw) ||
        (a.model ?? '').toLowerCase().includes(kw),
    )
  }, [agentsQuery.data, agentKeyword])

  const filteredTeams = useMemo(() => {
    const kw = teamKeyword.trim().toLowerCase()
    const list = teamsQuery.data?.records ?? []
    if (!kw) return list
    return list.filter(
      (t) =>
        t.name.toLowerCase().includes(kw) ||
        (t.description ?? '').toLowerCase().includes(kw) ||
        localizeRoutingMode(t.routingMode).toLowerCase().includes(kw),
    )
  }, [teamsQuery.data, teamKeyword])

  const saveAgentMutation = useMutation({
    mutationFn: async () => {
      const payload: Agent = {
        ...(editingAgent ?? {}),
        name: agentForm.name.trim(),
        description: agentForm.description.trim(),
        model: agentForm.model.trim(),
        systemPrompt: agentForm.systemPrompt,
        enabled: editingAgent?.enabled ?? 1,
      }
      if (editingAgent?.id) await updateAgent(payload)
      else await addAgent(payload)
    },
    onSuccess: () => {
      setAgentDialogOpen(false)
      toast.success(editingAgent ? 'Agent 已更新' : 'Agent 已创建')
      void qc.invalidateQueries({ queryKey: ['agents'] })
    },
    onError: (err) => {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '保存 Agent 失败'))
    },
  })

  const deleteAgentMutation = useMutation({
    mutationFn: deleteAgent,
    onSuccess: (_, id) => {
      setPendingDeleteAgent(null)
      if (runningAgent?.id === id) closeAgentDrawer()
      toast.success('Agent 已删除')
      void qc.invalidateQueries({ queryKey: ['agents'] })
    },
    onError: (err) => {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '删除 Agent 失败'))
    },
  })

  const saveTeamMutation = useMutation({
    mutationFn: async () => {
      const existing = editingTeam ? parseTeamConfig(editingTeam.config) : null
      const preservedAgents = teamForm.agentIds.map(
        (id) => existing?.memberEntriesById.get(id) ?? id,
      )
      const payload: AgentTeam = {
        name: teamForm.name.trim(),
        description: teamForm.description.trim(),
        routingMode: teamForm.routingMode,
        config: {
          ...(existing?.rawConfig ?? {}),
          agents: preservedAgents,
          max_steps: teamForm.maxSteps,
          stop_condition: existing?.stopCondition ?? 'final_answer',
        },
      }
      if (editingTeam?.id) await updateAgentTeam(editingTeam.id, payload)
      else await addAgentTeam(payload)
    },
    onSuccess: () => {
      setTeamDialogOpen(false)
      toast.success(editingTeam ? '协作团队已更新' : '协作团队已创建')
      void qc.invalidateQueries({ queryKey: ['agent-teams'] })
    },
    onError: (err) => {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '保存协作团队失败'))
    },
  })

  const deleteTeamMutation = useMutation({
    mutationFn: deleteAgentTeam,
    onSuccess: (_, id) => {
      setPendingDeleteTeam(null)
      if (runningTeam?.id === id) closeTeamDrawer()
      toast.success('协作团队已删除')
      void qc.invalidateQueries({ queryKey: ['agent-teams'] })
    },
    onError: (err) => {
      toast.error(localizeRequestError(err instanceof Error ? err.message : '删除协作团队失败'))
    },
  })

  const teamRunMutation = useMutation({
    mutationFn: ({ id, input }: { id: number; input: string; seq: number }) =>
      runAgentTeam(id, input),
    onMutate: ({ id, seq }) => {
      activeTeamRunRef.current = { teamId: id, seq }
      setRunningTeamId(id)
      setTeamRunRequestError(null)
    },
    onSuccess: (res, variables) => {
      if (
        activeTeamRunRef.current?.seq !== variables.seq ||
        runningTeamIdRef.current !== variables.id
      ) {
        return
      }
      setTeamResult(res)
      // Agent Team 的 data.status / errorMsg 决定执行结果，禁止将 HTTP 200 一律视为成功
      if (isTeamRunSucceeded(res)) {
        toast.success('协作团队执行完成')
      } else {
        toast.error(res.errorMsg || '协作团队执行未成功，请查看下方步骤详情。')
      }
    },
    onError: (err, variables) => {
      if (
        activeTeamRunRef.current?.seq !== variables.seq ||
        runningTeamIdRef.current !== variables.id
      ) {
        return
      }
      const msg = localizeRequestError(err instanceof Error ? err.message : '协作团队运行请求失败')
      setTeamRunRequestError(msg)
      toast.error(msg)
    },
    onSettled: (_, __, variables) => {
      if (activeTeamRunRef.current?.seq === variables.seq) {
        activeTeamRunRef.current = null
        setRunningTeamId(null)
      }
    },
  })

  function openCreateAgentDialog() {
    setEditingAgent(null)
    setAgentForm({ name: '', description: '', model: '', systemPrompt: '' })
    setAgentFormError(null)
    setAgentDialogOpen(true)
  }

  function openEditAgentDialog(agent: Agent) {
    setEditingAgent(agent)
    setAgentForm({
      name: agent.name,
      description: agent.description || '',
      model: agent.model || '',
      systemPrompt: agent.systemPrompt || '',
    })
    setAgentFormError(null)
    setAgentDialogOpen(true)
  }

  function handleSubmitAgent() {
    if (!agentForm.name.trim()) {
      setAgentFormError('请输入 Agent 名称')
      return
    }
    setAgentFormError(null)
    saveAgentMutation.mutate()
  }

  function openAgentDrawer(agent: Agent) {
    abortRef.current?.abort()
    abortRef.current = null
    setRunningAgent(agent)
    setIsStreaming(false)
    setSteps([])
    setAnswer('')
    setAgentRunError(null)
    setAgentRunStatus('IDLE')
    setAgentUsage(null)
  }

  function closeAgentDrawer() {
    abortRef.current?.abort()
    abortRef.current = null
    setIsStreaming(false)
    setRunningAgent(null)
  }

  async function startAgentRun() {
    if (!runningAgent?.id || !runInput.trim() || isStreaming) return
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setIsStreaming(true)
    setSteps([])
    setAnswer('')
    setAgentRunError(null)
    setAgentRunStatus('RUNNING')
    setAgentUsage(null)

    await runAgentStream(
      runningAgent.id,
      runInput.trim(),
      {
        onStep: (step) => {
          if (abortRef.current !== ctrl) return
          setSteps((prev) => [...prev, step])
        },
        onAnswer: (out) => {
          if (abortRef.current !== ctrl) return
          setAnswer(out)
        },
        onUsage: (usage) => {
          if (abortRef.current !== ctrl) return
          setAgentUsage(usage)
        },
        onDone: () => {
          if (abortRef.current !== ctrl) return
          setIsStreaming(false)
          setAgentRunStatus('SUCCEEDED')
        },
        onCancel: () => {
          if (abortRef.current !== ctrl) return
          setIsStreaming(false)
          setAgentRunStatus('IDLE')
        },
        onError: (err) => {
          if (abortRef.current !== ctrl) return
          const msg = localizeRequestError(err)
          setIsStreaming(false)
          setAgentRunStatus('FAILED')
          setAgentRunError(msg)
          toast.error(msg)
        },
      },
      ctrl.signal,
    )
  }

  function openCreateTeamDialog() {
    setEditingTeam(null)
    setTeamForm({
      name: '',
      description: '',
      routingMode: 'supervisor',
      maxSteps: 20,
      agentIds: [],
    })
    setTeamFormError(null)
    setTeamDialogOpen(true)
  }

  function openEditTeamDialog(team: AgentTeam) {
    const parsed = parseTeamConfig(team.config)
    setEditingTeam(team)
    setTeamForm({
      name: team.name,
      description: team.description || '',
      routingMode: team.routingMode || 'supervisor',
      maxSteps: parsed.maxSteps,
      agentIds: parsed.agents,
    })
    setTeamFormError(null)
    setTeamDialogOpen(true)
  }

  function handleSubmitTeam() {
    if (!teamForm.name.trim()) {
      setTeamFormError('请输入协作团队名称')
      return
    }
    setTeamFormError(null)
    saveTeamMutation.mutate()
  }

  function toggleTeamMember(agentId: number) {
    setTeamForm((prev) => ({
      ...prev,
      agentIds: prev.agentIds.includes(agentId)
        ? prev.agentIds.filter((id) => id !== agentId)
        : [...prev.agentIds, agentId],
    }))
  }

  function openTeamDrawer(team: AgentTeam) {
    runningTeamIdRef.current = team.id ?? null
    setRunningTeam(team)
    setTeamResult(null)
    setTeamRunRequestError(null)
  }

  function closeTeamDrawer() {
    runningTeamIdRef.current = null
    setRunningTeam(null)
  }

  const isCurrentTeamRunning =
    teamRunMutation.isPending && runningTeam?.id != null && runningTeamId === runningTeam.id

  function handleStartTeamRun() {
    if (!runningTeam?.id || !teamInput.trim() || isCurrentTeamRunning) return
    const seq = ++teamRunSeqRef.current
    teamRunMutation.mutate({ id: runningTeam.id, input: teamInput.trim(), seq })
  }

  const teamResultSucceeded = teamResult ? isTeamRunSucceeded(teamResult) : false

  return (
    <PageShell width="wide">
      <PageHeader
        title="Agent 智能体"
        description="单 Agent 流式工具调用轨迹调试与多 Agent 协作团队编排"
        divided
        actions={
          activeTab === 'teams' ? (
            <Button size="sm" onClick={openCreateTeamDialog}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新建协作团队
            </Button>
          ) : (
            <Button size="sm" onClick={openCreateAgentDialog}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新建 Agent
            </Button>
          )
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList variant="underline" className="w-full">
          <TabsTrigger value="agents">
            单 Agent
            <span className="text-[11px] text-ink-muted tabular-nums">
              ({agentsQuery.data?.length ?? 0})
            </span>
          </TabsTrigger>
          <TabsTrigger value="teams">
            协作团队
            <span className="text-[11px] text-ink-muted tabular-nums">
              ({teamsQuery.data?.total ?? teamsQuery.data?.records?.length ?? 0})
            </span>
          </TabsTrigger>
        </TabsList>

        {/* Single Agent Tab */}
        <TabsContent value="agents" className="space-y-4">
          <PageToolbar
            left={
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                  aria-hidden="true"
                />
                <Input
                  size="sm"
                  value={agentKeyword}
                  onChange={(e) => setAgentKeyword(e.target.value)}
                  placeholder="搜索 Agent 名称、描述或模型…"
                  aria-label="搜索 Agent"
                  className="pl-8"
                />
              </div>
            }
            right={
              <span className="text-xs text-ink-muted tabular-nums">
                共 {filteredAgents.length} 个 Agent
              </span>
            }
          />

          {agentsQuery.isLoading ? (
            <SkeletonCards count={6} columns={3} />
          ) : agentsQuery.isError ? (
            <ErrorState
              title="加载 Agent 列表失败"
              message={agentsQuery.error instanceof Error ? agentsQuery.error.message : null}
              onRetry={() => void agentsQuery.refetch()}
            />
          ) : filteredAgents.length === 0 ? (
            <EmptyState
              icon={<Bot className="h-4 w-4" aria-hidden="true" />}
              title={agentKeyword.trim() ? '无匹配的 Agent' : '暂无 Agent 智能体'}
              description={
                agentKeyword.trim()
                  ? '请尝试调整搜索关键词'
                  : '创建一个配置了系统提示词与绑定模型的单 Agent，随时通过侧滑抽屉流式调试'
              }
              action={
                !agentKeyword.trim() ? (
                  <Button size="sm" onClick={openCreateAgentDialog}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    新建 Agent
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filteredAgents.map((agent) => (
                <Card key={agent.id ?? agent.name} className="flex flex-col justify-between">
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="truncate">{agent.name}</CardTitle>
                      <StatusBadge status={agent.enabled ?? 1} />
                    </div>
                    <CardDescription className="line-clamp-2 min-h-[36px]">
                      {agent.description || '暂无描述'}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="pt-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="secondary" className="font-mono">
                        {agent.model || '默认模型'}
                      </Badge>
                      {agent.id != null ? (
                        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                          ID #{agent.id}
                        </span>
                      ) : null}
                    </div>
                  </CardContent>

                  <CardFooter className="flex items-center justify-between gap-2">
                    <Button size="xs" onClick={() => openAgentDrawer(agent)}>
                      <Play className="h-3 w-3" aria-hidden="true" />
                      运行调试
                    </Button>
                    <div className="flex items-center gap-1">
                      <Tooltip content="编辑 Agent" side="top">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`编辑 Agent ${agent.name}`}
                          onClick={() => openEditAgentDialog(agent)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </Tooltip>
                      {agent.id != null ? (
                        <Tooltip content="删除 Agent" side="top">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`删除 Agent ${agent.name}`}
                            className="text-danger hover:bg-danger-bg hover:text-danger"
                            onClick={() => setPendingDeleteAgent(agent)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </Tooltip>
                      ) : null}
                    </div>
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Collaboration Teams Tab */}
        <TabsContent value="teams" className="space-y-4">
          <PageToolbar
            left={
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                  aria-hidden="true"
                />
                <Input
                  size="sm"
                  value={teamKeyword}
                  onChange={(e) => setTeamKeyword(e.target.value)}
                  placeholder="搜索团队名称或路由模式…"
                  aria-label="搜索协作团队"
                  className="pl-8"
                />
              </div>
            }
            right={
              <span className="text-xs text-ink-muted tabular-nums">
                共 {filteredTeams.length} 个协作团队
              </span>
            }
          />

          {teamsQuery.isLoading ? (
            <SkeletonCards count={4} columns={2} />
          ) : teamsQuery.isError ? (
            <ErrorState
              title="加载协作团队失败"
              message={teamsQuery.error instanceof Error ? teamsQuery.error.message : null}
              onRetry={() => void teamsQuery.refetch()}
            />
          ) : filteredTeams.length === 0 ? (
            <EmptyState
              icon={<Users className="h-4 w-4" aria-hidden="true" />}
              title={teamKeyword.trim() ? '无匹配的协作团队' : '暂无协作团队'}
              description={
                teamKeyword.trim()
                  ? '请尝试调整搜索关键词'
                  : '组合多个单 Agent 并配置协作路由模式，以主管调度、顺序或轮询方式完成复杂任务'
              }
              action={
                !teamKeyword.trim() ? (
                  <Button size="sm" onClick={openCreateTeamDialog}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    新建协作团队
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {filteredTeams.map((team) => {
                const parsed = parseTeamConfig(team.config)
                return (
                  <Card key={team.id ?? team.name} className="flex flex-col justify-between">
                    <CardHeader>
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="truncate">{team.name}</CardTitle>
                        <Badge variant="default">{localizeRoutingMode(team.routingMode)}</Badge>
                      </div>
                      <CardDescription className="line-clamp-2 min-h-[36px]">
                        {team.description || '暂无描述'}
                      </CardDescription>
                    </CardHeader>

                    <CardContent className="space-y-2 pt-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                        <span className="tabular-nums">成员 {parsed.agents.length} 个</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">步数上限 {parsed.maxSteps}</span>
                      </div>
                      {parsed.agents.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {parsed.agents.map((memberId) => (
                            <Badge key={memberId} variant="outline" className="text-[11px]">
                              {agentNameMap.get(memberId) ?? `Agent #${memberId}`}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <div className="text-xs text-ink-muted">尚未绑定成员 Agent</div>
                      )}
                    </CardContent>

                    <CardFooter className="flex items-center justify-between gap-2">
                      <Button size="xs" disabled={!team.id} onClick={() => openTeamDrawer(team)}>
                        <Play className="h-3 w-3" aria-hidden="true" />
                        运行协作团队
                      </Button>
                      <div className="flex items-center gap-1">
                        <Tooltip content="编辑协作团队" side="top">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`编辑协作团队 ${team.name}`}
                            onClick={() => openEditTeamDialog(team)}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </Tooltip>
                        {team.id != null ? (
                          <Tooltip content="删除协作团队" side="top">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`删除协作团队 ${team.name}`}
                              className="text-danger hover:bg-danger-bg hover:text-danger"
                              onClick={() => setPendingDeleteTeam(team)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </Tooltip>
                        ) : null}
                      </div>
                    </CardFooter>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Single Agent Slide-Over Debug Drawer */}
      <Sheet open={runningAgent !== null} onOpenChange={(open) => !open && closeAgentDrawer()}>
        <SheetContent side="right" className="w-full max-w-[95vw] sm:w-[560px]">
          <SheetHeader>
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle className="truncate">流式调试：{runningAgent?.name}</SheetTitle>
              {agentRunStatus !== 'IDLE' ? <StatusBadge status={agentRunStatus} /> : null}
            </div>
            <SheetDescription>
              模型：{runningAgent?.model || '默认模型'} · 实时观察 Think → Act 步骤与最终回答
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-4">
            <div className="flex items-center gap-2">
              <Input
                value={runInput}
                onChange={(e) => setRunInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void startAgentRun()
                  }
                }}
                placeholder="输入任务指令，按 Enter 执行…"
                aria-label="Agent 任务指令"
                disabled={isStreaming}
              />
              {isStreaming ? (
                <Button variant="destructive" size="sm" onClick={() => abortRef.current?.abort()}>
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  停止
                </Button>
              ) : (
                <Button size="sm" disabled={!runInput.trim()} onClick={() => void startAgentRun()}>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  执行
                </Button>
              )}
            </div>

            {agentRunError ? (
              <InlineAlert variant="danger" title="执行失败">
                {agentRunError}
              </InlineAlert>
            ) : null}

            {isStreaming ? (
              <div className="flex items-center gap-2 rounded-[var(--radius-control)] border border-line bg-surface-subtle/60 px-3 py-2 text-xs text-ink-secondary">
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-primary-text"
                  aria-hidden="true"
                />
                <span>Agent 正在执行推理与工具调用…</span>
              </div>
            ) : null}

            {steps.length > 0 ? (
              <div className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface">
                <div className="flex items-center justify-between border-b border-line bg-surface-subtle/60 px-3 py-2 text-xs font-semibold text-ink">
                  <span>执行轨迹</span>
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                    {steps.length} 步
                  </span>
                </div>
                <div className="divide-y divide-line">
                  {steps.map((st, idx) => (
                    <div key={`${st.type}-${st.tool ?? 'step'}-${idx}`} className="p-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                          #{idx + 1}
                        </span>
                        <Badge variant="outline">{localizeStepType(st.type)}</Badge>
                        {st.tool ? (
                          <span className="font-mono font-medium text-ink">{st.tool}</span>
                        ) : null}
                      </div>
                      {st.content ? (
                        <div className="mt-1.5 whitespace-pre-wrap text-ink-secondary leading-5">
                          {st.content}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {answer ? (
              <div className="space-y-2 border-t border-line pt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-ink">最终回答</span>
                  {agentUsage ? (
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      Tokens：
                      {agentUsage.totalTokens !== null
                        ? agentUsage.totalTokens.toLocaleString()
                        : '未采集'}
                    </span>
                  ) : null}
                </div>
                <MarkdownView content={answer} />
              </div>
            ) : !isStreaming && steps.length === 0 && !agentRunError ? (
              <EmptyState
                compact
                icon={<Terminal className="h-4 w-4" aria-hidden="true" />}
                title="准备就绪"
                description="在上方输入任务指令并按 Enter，即可实时查看工具调用步骤与最终回答"
              />
            ) : null}
          </SheetBody>
        </SheetContent>
      </Sheet>

      {/* Team Run Slide-Over Drawer */}
      <Sheet open={runningTeam !== null} onOpenChange={(open) => !open && closeTeamDrawer()}>
        <SheetContent side="right" className="w-full max-w-[95vw] sm:w-[600px]">
          <SheetHeader>
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle className="truncate">协作团队运行：{runningTeam?.name}</SheetTitle>
              {isCurrentTeamRunning ? (
                <StatusBadge status="RUNNING" />
              ) : teamResult ? (
                <StatusBadge status={teamResult.status || 'UNKNOWN'} />
              ) : null}
            </div>
            <SheetDescription>
              路由模式：{localizeRoutingMode(runningTeam?.routingMode)} ·
              终态由服务端返回的实际状态与错误信息决定
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-4">
            <div className="flex items-center gap-2">
              <Input
                value={teamInput}
                onChange={(e) => setTeamInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    handleStartTeamRun()
                  }
                }}
                placeholder="输入交由协作团队处理的任务指令，按 Enter 执行…"
                aria-label="协作团队任务指令"
                disabled={isCurrentTeamRunning}
              />
              <Button
                size="sm"
                loading={isCurrentTeamRunning}
                disabled={!teamInput.trim()}
                onClick={handleStartTeamRun}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                执行
              </Button>
            </div>

            {teamRunRequestError ? (
              <InlineAlert variant="danger" title="运行请求失败">
                {teamRunRequestError}
              </InlineAlert>
            ) : null}

            {isCurrentTeamRunning ? (
              <div className="flex items-center gap-2 rounded-[var(--radius-control)] border border-line bg-surface-subtle/60 px-3 py-2 text-xs text-ink-secondary">
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-primary-text"
                  aria-hidden="true"
                />
                <span>协作团队正在按路由策略执行成员任务…</span>
              </div>
            ) : null}

            {teamResult ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-line bg-surface-subtle/50 px-3 py-2 text-xs">
                  <span className="font-mono font-medium text-ink tabular-nums">
                    Run #{teamResult.runId}
                  </span>
                  <StatusBadge status={teamResult.status || 'UNKNOWN'} />
                </div>

                {!teamResultSucceeded ? (
                  <InlineAlert variant="danger" title="团队执行失败">
                    {teamResult.errorMsg || '协作团队执行未成功，请查看下方步骤详情。'}
                  </InlineAlert>
                ) : null}

                {teamResult.steps && teamResult.steps.length > 0 ? (
                  <div className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface">
                    <div className="flex items-center justify-between border-b border-line bg-surface-subtle/60 px-3 py-2 text-xs font-semibold text-ink">
                      <span>协作步骤</span>
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                        {teamResult.steps.length} 步
                      </span>
                    </div>
                    <div className="divide-y divide-line">
                      {teamResult.steps.map((step) => (
                        <div key={step.id ?? step.stepNo} className="space-y-1.5 p-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                                #{step.stepNo}
                              </span>
                              <span className="font-medium text-ink">
                                {step.agentId != null
                                  ? (agentNameMap.get(step.agentId) ?? `Agent #${step.agentId}`)
                                  : '协调节点'}
                              </span>
                              {step.stepType ? (
                                <Badge variant="outline">{localizeStepType(step.stepType)}</Badge>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-1.5">
                              {step.latencyMs != null ? (
                                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                                  {step.latencyMs} ms
                                </span>
                              ) : null}
                              {step.status ? <StatusBadge status={step.status} /> : null}
                            </div>
                          </div>
                          {hasVisibleStepOutput(step.output) ? (
                            <pre className="max-h-28 overflow-auto rounded-[var(--radius-sm)] border border-line bg-surface-subtle/60 p-2 font-mono text-[11px] text-ink-secondary">
                              {step.output}
                            </pre>
                          ) : null}
                          {step.errorMsg ? (
                            <p className="text-xs text-danger">{step.errorMsg}</p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {teamResult.output ? (
                  <div className="space-y-2 border-t border-line pt-4">
                    <div className="text-xs font-semibold text-ink">最终输出</div>
                    <MarkdownView content={teamResult.output} />
                  </div>
                ) : null}
              </div>
            ) : !isCurrentTeamRunning && !teamRunRequestError ? (
              <EmptyState
                compact
                icon={<Users className="h-4 w-4" aria-hidden="true" />}
                title="等待任务输入"
                description="输入任务指令后点击执行，将展示团队运行终态、各成员步骤耗时与最终输出"
              />
            ) : null}
          </SheetBody>
        </SheetContent>
      </Sheet>

      {/* Create / Edit Single Agent Dialog */}
      <Dialog open={agentDialogOpen} onOpenChange={setAgentDialogOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{editingAgent ? '编辑 Agent' : '新建 Agent'}</DialogTitle>
            <DialogDescription>
              配置智能体名称、推理模型与系统提示词，按当前用户私有归属隔离
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <FormField label="名称" htmlFor="ag-name" required error={agentFormError}>
              <Input
                id="ag-name"
                value={agentForm.name}
                invalid={Boolean(agentFormError)}
                placeholder="例如：代码评审助手"
                onChange={(e) => {
                  setAgentForm((f) => ({ ...f, name: e.target.value }))
                  if (agentFormError) setAgentFormError(null)
                }}
              />
            </FormField>

            <FormField
              label="模型（可选）"
              htmlFor="ag-model"
              hint={
                enabledModels.length > 0
                  ? '留空将使用系统默认模型'
                  : '未获取到模型列表，可留空或手动输入模型标识'
              }
            >
              {enabledModels.length > 0 ? (
                <Select
                  id="ag-model"
                  value={agentForm.model}
                  onChange={(e) => setAgentForm((f) => ({ ...f, model: e.target.value }))}
                >
                  <option value="">使用系统默认模型</option>
                  {enabledModels.map((m) => (
                    <option key={m.id ?? m.modelName} value={m.modelName}>
                      {m.modelName}
                      {m.provider ? ` (${m.provider})` : ''}
                    </option>
                  ))}
                  {hasCustomAgentModel ? (
                    <option value={agentForm.model}>{agentForm.model}（当前配置）</option>
                  ) : null}
                </Select>
              ) : (
                <Input
                  id="ag-model"
                  value={agentForm.model}
                  placeholder="留空使用默认模型"
                  onChange={(e) => setAgentForm((f) => ({ ...f, model: e.target.value }))}
                />
              )}
            </FormField>

            <FormField label="描述" htmlFor="ag-desc">
              <Input
                id="ag-desc"
                value={agentForm.description}
                placeholder="简述该 Agent 的职责与适用场景"
                onChange={(e) => setAgentForm((f) => ({ ...f, description: e.target.value }))}
              />
            </FormField>

            <FormField label="系统提示词" htmlFor="ag-prompt">
              <Textarea
                id="ag-prompt"
                rows={4}
                value={agentForm.systemPrompt}
                placeholder="定义 Agent 的角色、推理原则与输出规范…"
                onChange={(e) => setAgentForm((f) => ({ ...f, systemPrompt: e.target.value }))}
              />
            </FormField>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={saveAgentMutation.isPending}
              onClick={() => setAgentDialogOpen(false)}
            >
              取消
            </Button>
            <Button size="sm" loading={saveAgentMutation.isPending} onClick={handleSubmitAgent}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create / Edit Collaboration Team Dialog */}
      <Dialog open={teamDialogOpen} onOpenChange={setTeamDialogOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{editingTeam ? '编辑协作团队' : '新建协作团队'}</DialogTitle>
            <DialogDescription>
              选择已创建的单 Agent 成员与协作路由模式，配置最大步数预算
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <FormField label="团队名称" htmlFor="team-name" required error={teamFormError}>
              <Input
                id="team-name"
                value={teamForm.name}
                invalid={Boolean(teamFormError)}
                placeholder="例如：研发方案评审小组"
                onChange={(e) => {
                  setTeamForm((f) => ({ ...f, name: e.target.value }))
                  if (teamFormError) setTeamFormError(null)
                }}
              />
            </FormField>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField label="路由模式" htmlFor="team-routing">
                <Select
                  id="team-routing"
                  value={teamForm.routingMode}
                  onChange={(e) => setTeamForm((f) => ({ ...f, routingMode: e.target.value }))}
                >
                  <option value="supervisor">主管调度</option>
                  <option value="sequential">顺序协作</option>
                  <option value="round_robin">轮询协作</option>
                </Select>
              </FormField>

              <FormField label="最大步数（1–100）" htmlFor="team-max-steps">
                <Input
                  id="team-max-steps"
                  type="number"
                  min={1}
                  max={100}
                  className="tabular-nums"
                  value={teamForm.maxSteps}
                  onChange={(e) =>
                    setTeamForm((f) => ({
                      ...f,
                      maxSteps: Math.min(100, Math.max(1, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </FormField>
            </div>

            <FormField label="描述" htmlFor="team-desc">
              <Input
                id="team-desc"
                value={teamForm.description}
                placeholder="简述团队的协作目标与分工方式"
                onChange={(e) => setTeamForm((f) => ({ ...f, description: e.target.value }))}
              />
            </FormField>

            <fieldset className="space-y-1.5">
              <legend className="text-xs font-medium text-ink">成员 Agent</legend>
              {(agentsQuery.data?.length ?? 0) === 0 && missingTeamAgentIds.length === 0 ? (
                <div className="rounded-[var(--radius-control)] border border-line bg-surface-subtle/50 p-3 text-xs text-ink-muted">
                  暂无可用 Agent，请先在「单 Agent」标签页创建成员。
                </div>
              ) : (
                <div className="max-h-40 divide-y divide-line overflow-y-auto rounded-[var(--radius-control)] border border-line bg-surface">
                  {missingTeamAgentIds.map((missingId) => (
                    <label
                      key={`missing-${missingId}`}
                      className="flex cursor-pointer items-center justify-between gap-2 bg-warning-bg/30 px-3 py-2 text-xs hover:bg-surface-hover"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked
                          onChange={() => toggleTeamMember(missingId)}
                          className="h-3.5 w-3.5 rounded border-line accent-[var(--c-primary)]"
                        />
                        <span className="truncate font-medium text-warning-text">
                          Agent #{missingId}（已删除/不可用）
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-muted">
                        取消勾选以移除
                      </span>
                    </label>
                  ))}
                  {(agentsQuery.data ?? []).map((agent) => {
                    if (agent.id == null) return null
                    const checked = teamForm.agentIds.includes(agent.id)
                    return (
                      <label
                        key={agent.id}
                        className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-surface-hover"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTeamMember(agent.id!)}
                            className="h-3.5 w-3.5 rounded border-line accent-[var(--c-primary)]"
                          />
                          <span className="truncate font-medium text-ink">{agent.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-ink-muted">
                          {agent.model || '默认模型'}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
              <p className="text-[11px] text-ink-muted">
                已选择 {teamForm.agentIds.length} 个成员；运行时仅调度当前用户拥有的 Agent
              </p>
            </fieldset>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={saveTeamMutation.isPending}
              onClick={() => setTeamDialogOpen(false)}
            >
              取消
            </Button>
            <Button size="sm" loading={saveTeamMutation.isPending} onClick={handleSubmitTeam}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Delete Agent */}
      <ConfirmDialog
        open={pendingDeleteAgent !== null}
        onOpenChange={(open) => !open && setPendingDeleteAgent(null)}
        title="删除 Agent"
        description={`确认删除 Agent「${pendingDeleteAgent?.name ?? ''}」？删除后引用该 Agent 的工作流或团队将无法继续调度。`}
        confirmText="确认删除"
        loading={deleteAgentMutation.isPending}
        onConfirm={() => {
          if (pendingDeleteAgent?.id) deleteAgentMutation.mutate(pendingDeleteAgent.id)
        }}
      />

      {/* Confirm Delete Team */}
      <ConfirmDialog
        open={pendingDeleteTeam !== null}
        onOpenChange={(open) => !open && setPendingDeleteTeam(null)}
        title="删除协作团队"
        description={`确认删除协作团队「${pendingDeleteTeam?.name ?? ''}」？`}
        confirmText="确认删除"
        loading={deleteTeamMutation.isPending}
        onConfirm={() => {
          if (pendingDeleteTeam?.id) deleteTeamMutation.mutate(pendingDeleteTeam.id)
        }}
      />
    </PageShell>
  )
}
