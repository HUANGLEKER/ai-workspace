import { Bot, Pencil, Play, Plus, Search, Trash2 } from 'lucide-react'
import type { Agent } from '@/api/agent'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Input,
  PageToolbar,
  SkeletonCards,
  StatusBadge,
  Tooltip,
} from '@/components/ui'
import { formatTime } from '@/utils/format'

export interface AgentCardGridProps {
  agents: Agent[]
  keyword: string
  onKeywordChange: (value: string) => void
  hasSearchQuery: boolean
  isLoading: boolean
  isError: boolean
  errorMessage?: string | null
  onRetry: () => void
  onCreate: () => void
  onDebug: (agent: Agent) => void
  onEdit: (agent: Agent) => void
  onDelete: (agent: Agent) => void
}

export function AgentCardGrid({
  agents,
  keyword,
  onKeywordChange,
  hasSearchQuery,
  isLoading,
  isError,
  errorMessage,
  onRetry,
  onCreate,
  onDebug,
  onEdit,
  onDelete,
}: AgentCardGridProps) {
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
              placeholder="搜索 Agent 名称、描述或模型…"
              aria-label="搜索 Agent"
              className="pl-8"
            />
          </div>
        }
        right={
          <span className="text-xs text-ink-muted tabular-nums">共 {agents.length} 个 Agent</span>
        }
      />

      {isLoading ? (
        <SkeletonCards count={6} columns={3} />
      ) : isError ? (
        <ErrorState title="加载 Agent 列表失败" message={errorMessage} onRetry={onRetry} />
      ) : agents.length === 0 ? (
        <EmptyState
          icon={<Bot className="h-4 w-4" aria-hidden="true" />}
          title={hasSearchQuery ? '无匹配的 Agent' : '暂无 Agent 智能体'}
          description={
            hasSearchQuery
              ? '请尝试调整搜索关键词'
              : '创建一个配置了系统提示词与绑定模型的单 Agent，随时通过侧滑抽屉流式调试'
          }
          action={
            !hasSearchQuery ? (
              <Button size="sm" onClick={onCreate}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                新建 Agent
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {agents.map((agent) => {
            const isDisabled = (agent.enabled ?? 1) !== 1
            return (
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
                    {agent.createTime ? (
                      <span className="ml-auto text-[11px] text-ink-muted tabular-nums">
                        {formatTime(agent.createTime)}
                      </span>
                    ) : null}
                  </div>
                </CardContent>

                <CardFooter className="flex items-center justify-between gap-2">
                  {isDisabled ? (
                    <Tooltip content="该 Agent 已停用，无法运行调试" side="top">
                      <span className="inline-flex">
                        <Button variant="outline" size="xs" disabled>
                          <Play className="h-3 w-3" aria-hidden="true" />
                          运行调试
                        </Button>
                      </span>
                    </Tooltip>
                  ) : (
                    <Button variant="outline" size="xs" onClick={() => onDebug(agent)}>
                      <Play className="h-3 w-3 text-primary-text" aria-hidden="true" />
                      运行调试
                    </Button>
                  )}

                  <div className="flex items-center gap-1">
                    <Tooltip content="编辑 Agent" side="top">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`编辑 Agent ${agent.name}`}
                        className="text-ink-muted hover:text-ink"
                        onClick={() => onEdit(agent)}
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
                          className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:text-danger"
                          onClick={() => onDelete(agent)}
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
    </div>
  )
}
