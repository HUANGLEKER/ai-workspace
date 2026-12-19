import { Pencil, Play, Plus, RefreshCw, Search, Trash2, Users } from 'lucide-react'
import { useMemo } from 'react'
import type { Agent, AgentTeam } from '@/api/agent'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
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
  PageToolbar,
  Select,
  SkeletonCards,
  Tooltip,
} from '@/components/ui'
import { formatTime } from '@/utils/format'
import { localizeRoutingMode, parseTeamConfig, type TeamFormState } from './types'

export interface TeamSectionProps {
  teams: AgentTeam[]
  agents: Agent[]
  agentNameMap: Map<number, string>
  agentsError?: string | null
  onRetryAgents?: () => void
  keyword: string
  onKeywordChange: (value: string) => void
  hasSearchQuery: boolean
  isLoading: boolean
  isError: boolean
  errorMessage?: string | null
  onRetry: () => void
  onCreate: () => void
  onRunTeam: (team: AgentTeam) => void
  onEditTeam: (team: AgentTeam) => void
  onDeleteTeam: (team: AgentTeam) => void
  dialogOpen: boolean
  onDialogOpenChange: (open: boolean) => void
  editingTeam: AgentTeam | null
  form: TeamFormState
  onFormChange: (updater: (prev: TeamFormState) => TeamFormState) => void
  formError: string | null
  onClearFormError: () => void
  onToggleMember: (agentId: number) => void
  isSubmitting: boolean
  onSubmit: () => void
}

export function TeamSection({
  teams,
  agents,
  agentNameMap,
  agentsError,
  onRetryAgents,
  keyword,
  onKeywordChange,
  hasSearchQuery,
  isLoading,
  isError,
  errorMessage,
  onRetry,
  onCreate,
  onRunTeam,
  onEditTeam,
  onDeleteTeam,
  dialogOpen,
  onDialogOpenChange,
  editingTeam,
  form,
  onFormChange,
  formError,
  onClearFormError,
  onToggleMember,
  isSubmitting,
  onSubmit,
}: TeamSectionProps) {
  const missingTeamAgentIds = useMemo(
    () => form.agentIds.filter((id) => !agentNameMap.has(id)),
    [form.agentIds, agentNameMap],
  )

  return (
    <div className="space-y-4">
      <PageToolbar
        left={
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <Input
              size="sm"
              value={keyword}
              onChange={(e) => onKeywordChange(e.target.value)}
              placeholder="搜索团队名称或路由模式…"
              aria-label="搜索协作团队"
              className="pl-8"
            />
          </div>
        }
        right={
          <span className="text-xs text-ink-muted tabular-nums">共 {teams.length} 个协作团队</span>
        }
      />

      {isLoading ? (
        <SkeletonCards count={4} columns={2} />
      ) : isError ? (
        <ErrorState title="加载协作团队失败" message={errorMessage} onRetry={onRetry} />
      ) : teams.length === 0 ? (
        <EmptyState
          icon={<Users className="h-4 w-4" aria-hidden="true" />}
          title={hasSearchQuery ? '无匹配的协作团队' : '暂无协作团队'}
          description={
            hasSearchQuery
              ? '请尝试调整搜索关键词'
              : '组合多个单 Agent 并配置协作路由模式，以主管调度、顺序或轮询方式完成复杂任务'
          }
          action={
            !hasSearchQuery ? (
              <Button size="sm" onClick={onCreate}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                新建协作团队
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {teams.map((team) => {
            const parsed = parseTeamConfig(team.config)
            return (
              <Card key={team.id ?? team.name} className="flex flex-col justify-between">
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="truncate">{team.name}</CardTitle>
                    <Badge variant="default" className="shrink-0 whitespace-nowrap">
                      {localizeRoutingMode(team.routingMode)}
                    </Badge>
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
                    {team.createTime ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatTime(team.createTime)}</span>
                      </>
                    ) : null}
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
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!team.id}
                    onClick={() => onRunTeam(team)}
                  >
                    <Play className="h-3 w-3 text-primary-text" aria-hidden="true" />
                    运行协作团队
                  </Button>
                  <div className="flex items-center gap-1">
                    <Tooltip content="编辑协作团队" side="top">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`编辑协作团队 ${team.name}`}
                        className="text-ink-muted hover:text-ink"
                        onClick={() => onEditTeam(team)}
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
                          className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:text-danger"
                          onClick={() => onDeleteTeam(team)}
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

      {/* Create / Edit Collaboration Team Dialog */}
      <Dialog open={dialogOpen} onOpenChange={onDialogOpenChange}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{editingTeam ? '编辑协作团队' : '新建协作团队'}</DialogTitle>
            <DialogDescription>
              选择已创建的单 Agent 成员与协作路由模式，配置最大步数预算
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <FormField label="团队名称" htmlFor="team-name" required error={formError}>
              <Input
                id="team-name"
                value={form.name}
                invalid={Boolean(formError)}
                placeholder="例如：研发方案评审小组"
                onChange={(e) => {
                  onFormChange((f) => ({ ...f, name: e.target.value }))
                  if (formError) onClearFormError()
                }}
              />
            </FormField>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField label="路由模式" htmlFor="team-routing">
                <Select
                  id="team-routing"
                  value={form.routingMode}
                  onChange={(e) => onFormChange((f) => ({ ...f, routingMode: e.target.value }))}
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
                  value={form.maxSteps}
                  onChange={(e) =>
                    onFormChange((f) => ({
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
                value={form.description}
                placeholder="简述团队的协作目标与分工方式"
                onChange={(e) => onFormChange((f) => ({ ...f, description: e.target.value }))}
              />
            </FormField>

            <fieldset className="space-y-1.5">
              <legend className="text-xs font-medium text-ink">成员 Agent</legend>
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
              {agents.length === 0 && missingTeamAgentIds.length === 0 ? (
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
                          onChange={() => onToggleMember(missingId)}
                          className="h-3.5 w-3.5 rounded border-line accent-[var(--c-primary)]"
                        />
                        <span className="truncate font-medium text-warning">
                          Agent #{missingId}（已删除/不可用）
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-muted">
                        取消勾选以移除
                      </span>
                    </label>
                  ))}
                  {agents.map((agent) => {
                    if (agent.id == null) return null
                    const checked = form.agentIds.includes(agent.id)
                    return (
                      <label
                        key={agent.id}
                        className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-surface-hover"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => onToggleMember(agent.id!)}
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
                已选择 {form.agentIds.length} 个成员；运行时仅调度当前用户拥有的 Agent
              </p>
            </fieldset>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={isSubmitting}
              onClick={() => onDialogOpenChange(false)}
            >
              取消
            </Button>
            <Button size="sm" loading={isSubmitting} onClick={onSubmit}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
