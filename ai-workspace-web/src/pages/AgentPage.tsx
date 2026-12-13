import {
  type Agent,
  type AgentStep,
  type AgentTeamRunResult,
  addAgent,
  deleteAgent,
  listAgents,
  pageAgentTeams,
  runAgentStream,
  runAgentTeam,
  updateAgent,
} from '@/api/agent'
import { MarkdownView } from '@/components/MarkdownView'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  PageHeader,
  PageShell,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Play, Plus, Square, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'

export function AgentPage() {
  const qc = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Agent | null>(null)
  const [form, setForm] = useState({ name: '', description: '', model: '', systemPrompt: '' })

  // Single agent streaming run state
  const [runningAgent, setRunningAgent] = useState<Agent | null>(null)
  const [runInput, setRunInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [steps, setSteps] = useState<AgentStep[]>([])
  const [answer, setAnswer] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  // Team run state
  const [teamInput, setTeamInput] = useState('')
  const [teamResult, setTeamResult] = useState<AgentTeamRunResult | null>(null)

  const agentsQuery = useQuery({ queryKey: ['agents'], queryFn: listAgents })
  const teamsQuery = useQuery({
    queryKey: ['agent-teams'],
    queryFn: () => pageAgentTeams({ page: 1, size: 20 }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: Agent = { ...(editing ?? {}), ...form, enabled: editing?.enabled ?? 1 }
      if (editing?.id) await updateAgent(payload)
      else await addAgent(payload)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? 'Agent 已更新' : 'Agent 已创建')
      void qc.invalidateQueries({ queryKey: ['agents'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteAgent,
    onSuccess: () => {
      toast.success('Agent 已删除')
      void qc.invalidateQueries({ queryKey: ['agents'] })
    },
  })

  const teamRunMutation = useMutation({
    mutationFn: ({ id, input }: { id: number; input: string }) => runAgentTeam(id, input),
    onSuccess: (res) => {
      setTeamResult(res)
      // Agent Team 的 data.status / errorMsg 决定执行结果，不将 HTTP 200 一律视为成功
      if (res.status === 'FAILED' || res.errorMsg) {
        toast.error(res.errorMsg || 'Team 执行失败')
      } else {
        toast.success('Team 执行完成')
      }
    },
  })

  async function startAgentRun() {
    if (!runningAgent?.id || !runInput.trim() || isStreaming) return
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setIsStreaming(true)
    setSteps([])
    setAnswer('')

    await runAgentStream(
      runningAgent.id,
      runInput.trim(),
      {
        onStep: (s) => setSteps((prev) => [...prev, s]),
        onAnswer: (out) => setAnswer(out),
        onDone: () => setIsStreaming(false),
        onCancel: () => setIsStreaming(false),
        onError: (err) => {
          setIsStreaming(false)
          toast.error(err)
        },
      },
      ctrl.signal,
    )
  }

  return (
    <PageShell>
      <PageHeader
        title="Agent 智能体"
        description="单 Agent 流式工具调用轨迹与多 Agent Team 协作编排"
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setForm({ name: '', description: '', model: '', systemPrompt: '' })
              setDialogOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            新建 Agent
          </Button>
        }
      />

      <Tabs defaultValue="agents">
        <TabsList>
          <TabsTrigger value="agents">单 Agent</TabsTrigger>
          <TabsTrigger value="teams">Agent Team</TabsTrigger>
        </TabsList>

        <TabsContent value="agents" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {(agentsQuery.data ?? []).map((a) => (
              <Card key={a.id} className="flex flex-col justify-between">
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle>{a.name}</CardTitle>
                    {a.model ? <Badge variant="outline">{a.model}</Badge> : null}
                  </div>
                  <CardDescription>{a.description || '暂无描述'}</CardDescription>
                </CardHeader>
                <CardContent className="flex justify-end gap-1.5">
                  <Button
                    size="sm"
                    onClick={() => {
                      setRunningAgent(a)
                      setSteps([])
                      setAnswer('')
                    }}
                  >
                    <Play className="h-3.5 w-3.5" />
                    运行
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditing(a)
                      setForm({
                        name: a.name,
                        description: a.description || '',
                        model: a.model || '',
                        systemPrompt: a.systemPrompt || '',
                      })
                      setDialogOpen(true)
                    }}
                  >
                    编辑
                  </Button>
                  {a.id ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger hover:text-danger"
                      onClick={() => {
                        if (window.confirm(`确认删除 Agent「${a.name}」？`))
                          deleteMutation.mutate(a.id!)
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>

          {runningAgent ? (
            <Card>
              <CardHeader>
                <CardTitle>流式调试：{runningAgent.name}</CardTitle>
                <CardDescription>实时观察 Think → Act 步骤与最终回答</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex gap-2">
                  <Input
                    value={runInput}
                    onChange={(e) => setRunInput(e.target.value)}
                    placeholder="输入任务指令…"
                  />
                  {isStreaming ? (
                    <Button variant="destructive" onClick={() => abortRef.current?.abort()}>
                      <Square className="h-4 w-4" />
                      停止
                    </Button>
                  ) : (
                    <Button disabled={!runInput.trim()} onClick={() => void startAgentRun()}>
                      执行
                    </Button>
                  )}
                </div>

                {steps.length > 0 ? (
                  <div className="space-y-2 rounded-xl border border-line bg-surface-sunken p-3 text-xs">
                    <div className="font-semibold text-ink">执行轨迹 ({steps.length})</div>
                    {steps.map((st, idx) => (
                      <div
                        key={`${st.type}-${st.tool ?? 'step'}-${idx}`}
                        className="rounded bg-surface p-2"
                      >
                        <Badge variant="outline" className="mr-2">
                          {st.type}
                        </Badge>
                        {st.tool ? <span className="font-mono font-medium">{st.tool}</span> : null}
                        {st.content ? (
                          <div className="mt-1 text-ink-muted">{st.content}</div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {answer ? (
                  <div className="rounded-xl border border-line bg-surface p-4">
                    <MarkdownView content={answer} />
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
        </TabsContent>

        <TabsContent value="teams" className="space-y-4">
          <div className="flex gap-2 max-w-xl">
            <Input
              value={teamInput}
              onChange={(e) => setTeamInput(e.target.value)}
              placeholder="输入要交由 Agent Team 协作处理的任务…"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(teamsQuery.data?.records ?? []).map((t) => (
              <Card key={t.id}>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle>{t.name}</CardTitle>
                    <Badge variant="secondary">{t.routingMode}</Badge>
                  </div>
                  <CardDescription>{t.description || '暂无描述'}</CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    size="sm"
                    disabled={!t.id || !teamInput.trim() || teamRunMutation.isPending}
                    onClick={() => teamRunMutation.mutate({ id: t.id!, input: teamInput.trim() })}
                  >
                    <Play className="h-3.5 w-3.5" />
                    运行 Team
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>

          {teamResult ? (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>Team 运行结果 (Run #{teamResult.runId})</CardTitle>
                  <Badge variant={teamResult.status === 'FAILED' ? 'danger' : 'success'}>
                    {teamResult.status}
                  </Badge>
                </div>
                {teamResult.errorMsg ? (
                  <CardDescription className="text-danger">{teamResult.errorMsg}</CardDescription>
                ) : null}
              </CardHeader>
              <CardContent>
                <MarkdownView content={teamResult.output || ''} />
              </CardContent>
            </Card>
          ) : null}
        </TabsContent>
      </Tabs>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑 Agent' : '新建 Agent'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="ag-name" className="text-xs font-medium text-ink">
                名称
              </label>
              <Input
                id="ag-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ag-model" className="text-xs font-medium text-ink">
                模型（可选）
              </label>
              <Input
                id="ag-model"
                value={form.model}
                onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ag-desc" className="text-xs font-medium text-ink">
                描述
              </label>
              <Input
                id="ag-desc"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ag-prompt" className="text-xs font-medium text-ink">
                系统提示词
              </label>
              <Textarea
                id="ag-prompt"
                rows={4}
                value={form.systemPrompt}
                onChange={(e) => setForm((f) => ({ ...f, systemPrompt: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
