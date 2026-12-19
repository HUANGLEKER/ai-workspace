import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  type Agent,
  type AgentTeam,
  addAgent,
  addAgentTeam,
  deleteAgent,
  deleteAgentTeam,
  listAgents,
  pageAgentTeams,
  updateAgent,
  updateAgentTeam,
} from '@/api/agent'
import { listModels } from '@/api/chat'
import {
  Button,
  ConfirmDialog,
  PageHeader,
  PageShell,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@/components/ui'
import { AgentCardGrid } from '@/features/agent/AgentCardGrid'
import { AgentDebugSheet } from '@/features/agent/AgentDebugSheet'
import { AgentFormDialog } from '@/features/agent/AgentFormDialog'
import { TeamDebugSheet } from '@/features/agent/TeamDebugSheet'
import { TeamSection } from '@/features/agent/TeamSection'
import {
  type AgentFormState,
  localizeRoutingMode,
  parseTeamConfig,
  type TeamFormState,
} from '@/features/agent/types'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { getErrorMessage } from '@/utils/format'

const EMPTY_AGENT_FORM: AgentFormState = {
  name: '',
  description: '',
  model: '',
  systemPrompt: '',
}

const EMPTY_TEAM_FORM: TeamFormState = {
  name: '',
  description: '',
  routingMode: 'supervisor',
  maxSteps: 20,
  agentIds: [],
}

export function AgentPage() {
  const qc = useQueryClient()
  const [activeTab, setActiveTab] = useState<'agents' | 'teams'>('agents')

  // Debounced search filters
  const [agentKeyword, setAgentKeyword] = useState('')
  const [teamKeyword, setTeamKeyword] = useState('')
  const debouncedAgentKeyword = useDebouncedValue(agentKeyword, 250)
  const debouncedTeamKeyword = useDebouncedValue(teamKeyword, 250)

  // Single Agent CRUD & debug drawer state
  const [agentDialogOpen, setAgentDialogOpen] = useState(false)
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null)
  const [agentForm, setAgentForm] = useState<AgentFormState>(EMPTY_AGENT_FORM)
  const [agentFormError, setAgentFormError] = useState<string | null>(null)
  const [pendingDeleteAgent, setPendingDeleteAgent] = useState<Agent | null>(null)
  const [runningAgent, setRunningAgent] = useState<Agent | null>(null)

  // Team CRUD & debug drawer state
  const [teamDialogOpen, setTeamDialogOpen] = useState(false)
  const [editingTeam, setEditingTeam] = useState<AgentTeam | null>(null)
  const [teamForm, setTeamForm] = useState<TeamFormState>(EMPTY_TEAM_FORM)
  const [teamFormError, setTeamFormError] = useState<string | null>(null)
  const [pendingDeleteTeam, setPendingDeleteTeam] = useState<AgentTeam | null>(null)
  const [runningTeam, setRunningTeam] = useState<AgentTeam | null>(null)

  const agentsQuery = useQuery({ queryKey: ['agents'], queryFn: listAgents })
  const modelsQuery = useQuery({
    queryKey: ['models'],
    queryFn: listModels,
    enabled: agentDialogOpen,
  })
  const teamsQuery = useQuery({
    queryKey: ['agent-teams'],
    queryFn: () => pageAgentTeams({ page: 1, size: 50 }),
    enabled: activeTab === 'teams',
  })

  const enabledModels = useMemo(
    () => (modelsQuery.data ?? []).filter((m) => m.enabled === 1),
    [modelsQuery.data],
  )

  const agentNameMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const a of agentsQuery.data ?? []) {
      if (a.id != null) map.set(a.id, a.name)
    }
    return map
  }, [agentsQuery.data])

  const filteredAgents = useMemo(() => {
    const kw = debouncedAgentKeyword.trim().toLowerCase()
    const list = agentsQuery.data ?? []
    if (!kw) return list
    return list.filter(
      (a) =>
        a.name.toLowerCase().includes(kw) ||
        (a.description ?? '').toLowerCase().includes(kw) ||
        (a.model ?? '').toLowerCase().includes(kw),
    )
  }, [agentsQuery.data, debouncedAgentKeyword])

  const filteredTeams = useMemo(() => {
    const kw = debouncedTeamKeyword.trim().toLowerCase()
    const list = teamsQuery.data?.records ?? []
    if (!kw) return list
    return list.filter(
      (t) =>
        t.name.toLowerCase().includes(kw) ||
        (t.description ?? '').toLowerCase().includes(kw) ||
        localizeRoutingMode(t.routingMode).toLowerCase().includes(kw),
    )
  }, [teamsQuery.data, debouncedTeamKeyword])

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
  })

  const deleteAgentMutation = useMutation({
    mutationFn: deleteAgent,
    onSuccess: (_, id) => {
      setPendingDeleteAgent(null)
      if (runningAgent?.id === id) setRunningAgent(null)
      toast.success('Agent 已删除')
      void qc.invalidateQueries({ queryKey: ['agents'] })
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
  })

  const deleteTeamMutation = useMutation({
    mutationFn: deleteAgentTeam,
    onSuccess: (_, id) => {
      setPendingDeleteTeam(null)
      if (runningTeam?.id === id) setRunningTeam(null)
      toast.success('协作团队已删除')
      void qc.invalidateQueries({ queryKey: ['agent-teams'] })
    },
  })

  function openCreateAgentDialog() {
    setEditingAgent(null)
    setAgentForm(EMPTY_AGENT_FORM)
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

  function openCreateTeamDialog() {
    setEditingTeam(null)
    setTeamForm(EMPTY_TEAM_FORM)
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

  const teamTotalCount =
    teamsQuery.data != null ? (teamsQuery.data.total ?? teamsQuery.data.records?.length ?? 0) : null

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

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as 'agents' | 'teams')}>
        <TabsList variant="underline" className="w-full">
          <TabsTrigger value="agents">
            单 Agent
            {agentsQuery.data != null ? (
              <span className="text-[11px] text-ink-muted tabular-nums">
                ({agentsQuery.data.length})
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="teams">
            协作团队
            {teamTotalCount != null ? (
              <span className="text-[11px] text-ink-muted tabular-nums">({teamTotalCount})</span>
            ) : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="agents">
          <AgentCardGrid
            agents={filteredAgents}
            keyword={agentKeyword}
            onKeywordChange={setAgentKeyword}
            hasSearchQuery={Boolean(debouncedAgentKeyword.trim())}
            isLoading={agentsQuery.isLoading}
            isError={agentsQuery.isError}
            errorMessage={
              agentsQuery.isError ? getErrorMessage(agentsQuery.error, '加载 Agent 列表失败') : null
            }
            onRetry={() => void agentsQuery.refetch()}
            onCreate={openCreateAgentDialog}
            onDebug={setRunningAgent}
            onEdit={openEditAgentDialog}
            onDelete={setPendingDeleteAgent}
          />
        </TabsContent>

        <TabsContent value="teams">
          <TeamSection
            teams={filteredTeams}
            agents={agentsQuery.data ?? []}
            agentNameMap={agentNameMap}
            agentsError={
              agentsQuery.isError ? getErrorMessage(agentsQuery.error, '加载 Agent 列表失败') : null
            }
            onRetryAgents={() => void agentsQuery.refetch()}
            keyword={teamKeyword}
            onKeywordChange={setTeamKeyword}
            hasSearchQuery={Boolean(debouncedTeamKeyword.trim())}
            isLoading={teamsQuery.isLoading}
            isError={teamsQuery.isError}
            errorMessage={
              teamsQuery.isError ? getErrorMessage(teamsQuery.error, '加载协作团队失败') : null
            }
            onRetry={() => void teamsQuery.refetch()}
            onCreate={openCreateTeamDialog}
            onRunTeam={setRunningTeam}
            onEditTeam={openEditTeamDialog}
            onDeleteTeam={setPendingDeleteTeam}
            dialogOpen={teamDialogOpen}
            onDialogOpenChange={setTeamDialogOpen}
            editingTeam={editingTeam}
            form={teamForm}
            onFormChange={setTeamForm}
            formError={teamFormError}
            onClearFormError={() => setTeamFormError(null)}
            onToggleMember={toggleTeamMember}
            isSubmitting={saveTeamMutation.isPending}
            onSubmit={handleSubmitTeam}
          />
        </TabsContent>
      </Tabs>

      <AgentDebugSheet agent={runningAgent} onClose={() => setRunningAgent(null)} />

      <TeamDebugSheet
        team={runningTeam}
        agentNameMap={agentNameMap}
        onClose={() => setRunningTeam(null)}
      />

      <AgentFormDialog
        open={agentDialogOpen}
        onOpenChange={setAgentDialogOpen}
        editingAgent={editingAgent}
        form={agentForm}
        onChange={setAgentForm}
        error={agentFormError}
        onClearError={() => setAgentFormError(null)}
        enabledModels={enabledModels}
        modelsError={
          modelsQuery.isError ? getErrorMessage(modelsQuery.error, '模型列表加载失败') : null
        }
        onRetryModels={() => void modelsQuery.refetch()}
        isSubmitting={saveAgentMutation.isPending}
        onSubmit={handleSubmitAgent}
      />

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
