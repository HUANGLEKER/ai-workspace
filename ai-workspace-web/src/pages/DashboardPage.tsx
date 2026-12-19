import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Activity, ArrowRight, ChevronRight, Plus, RefreshCw, Server } from 'lucide-react'
import { getDashboardStats, getDashboardWorkspace } from '@/api/dashboard'
import {
  Button,
  buttonVariants,
  EmptyState,
  ErrorState,
  PageHeader,
  PageShell,
  SkeletonRows,
  StatStrip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { formatTime, getErrorMessage } from '@/utils/format'

const ACTIVITY_TYPE_LABELS: Record<string, string> = {
  chat: 'AI 对话',
  rag: '知识库问答',
  kb: '知识库',
  knowledge: '知识库',
  document: '文档',
  doc: '文档',
  workflow: '工作流',
  workflow_run: '工作流运行',
  agent: 'Agent',
  evaluation: '评测实验',
  eval: '评测实验',
  file: '文件',
  prompt: '提示词',
  memory: '记忆',
  tool: '工具',
  plugin: '插件',
  webhook: 'Webhook',
  mcp: 'MCP',
}

function localizeActivityType(type: string): string {
  const key = (type || '').trim().toLowerCase()
  return ACTIVITY_TYPE_LABELS[key] ?? (type || '活动')
}

const QUICK_LINKS = [
  { to: '/chat', label: 'AI 对话' },
  { to: '/knowledge/rag', label: '知识库问答' },
  { to: '/workflow', label: '编排工作流' },
  { to: '/agent', label: 'Agent 调试' },
] as const

function formatKpi(value: number, incomplete?: boolean) {
  if (!incomplete) return value.toLocaleString()
  return value ? value.toLocaleString().concat('（部分）') : '未完整采集'
}

export function DashboardPage() {
  const workspaceQuery = useQuery({
    queryKey: ['dashboard', 'workspace'],
    queryFn: getDashboardWorkspace,
  })

  const statsQuery = useQuery({
    queryKey: ['dashboard', 'stats'],
    queryFn: getDashboardStats,
  })

  const stats = statsQuery.data
  const workspace = workspaceQuery.data

  const kpiItems =
    workspace?.kpis && workspace.kpis.length > 0
      ? workspace.kpis.map((k) => ({
          key: k.key,
          label: k.label,
          value: formatKpi(k.value, k.incomplete),
        }))
      : [
          {
            key: 'todaySessions',
            label: '今日会话',
            value: stats ? stats.todaySessions.toLocaleString() : '—',
          },
          {
            key: 'kbCount',
            label: '知识库',
            value: stats ? stats.kbCount.toLocaleString() : '—',
          },
          {
            key: 'docCount',
            label: '文档总数',
            value: stats ? stats.docCount.toLocaleString() : '—',
          },
          {
            key: 'todayTokens',
            label: '今日 Token',
            value: stats ? formatKpi(stats.todayTokens, stats.todayTokensIncomplete) : '—',
          },
        ]

  const isKpiLoading = workspaceQuery.isLoading && statsQuery.isLoading
  const isRefreshing = workspaceQuery.isFetching || statsQuery.isFetching
  const systemStatus = workspace?.systemStatus ?? []
  const onlineCount = systemStatus.filter((item) => item.status === 'UP').length

  const refetchAll = () => {
    void workspaceQuery.refetch()
    void statsQuery.refetch()
  }

  return (
    <PageShell>
      <PageHeader
        title="工作台概览"
        description="统一管理 AI 对话、知识库、Agent 智能体与自动化工作流"
        divided
        actions={
          <>
            <Button variant="outline" size="sm" disabled={isRefreshing} onClick={refetchAll}>
              <RefreshCw
                className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')}
                aria-hidden="true"
              />
              刷新数据
            </Button>
            <Link to="/workflow" className={buttonVariants({ size: 'sm' })}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新建工作流
            </Link>
          </>
        }
      />

      {workspaceQuery.isError && statsQuery.isError ? (
        <ErrorState
          title="工作台指标加载失败"
          message={getErrorMessage(workspaceQuery.error ?? statsQuery.error, '工作台指标加载失败')}
          onRetry={refetchAll}
        />
      ) : (
        <StatStrip items={kpiItems} loading={isKpiLoading} skeletonCount={4} />
      )}

      <nav
        aria-label="快捷入口"
        className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-line py-2.5 text-[13px]"
      >
        <span className="text-xs font-medium text-ink-muted">快捷启动</span>
        {QUICK_LINKS.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="group inline-flex items-center gap-1 font-medium text-ink-secondary transition-colors duration-[var(--duration-fast)] hover:text-primary-text"
          >
            <span>{item.label}</span>
            <ArrowRight
              className="h-3.5 w-3.5 text-ink-muted transition-[color,transform] duration-[var(--duration-fast)] group-hover:translate-x-0.5 group-hover:text-primary-text"
              aria-hidden="true"
            />
          </Link>
        ))}
      </nav>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface lg:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold tracking-tight text-ink">近期动态</h2>
            <span className="text-xs text-ink-muted">最近会话、文档与工作流记录</span>
          </div>
          {workspaceQuery.isLoading ? (
            <div className="p-4">
              <SkeletonRows rows={5} />
            </div>
          ) : workspaceQuery.isError ? (
            <div className="p-4">
              <ErrorState
                title="近期动态加载失败"
                message={getErrorMessage(workspaceQuery.error, '近期动态加载失败')}
                onRetry={() => void workspaceQuery.refetch()}
                compact
              />
            </div>
          ) : workspace?.activities && workspace.activities.length > 0 ? (
            <ul className="divide-y divide-line">
              {workspace.activities.map((act) => (
                <li key={`${act.type}-${act.resourceId}-${act.occurredAt}`}>
                  <Link
                    to={act.path}
                    className="group flex items-center justify-between gap-4 px-4 py-3 transition-colors duration-[var(--duration-fast)] hover:bg-surface-hover focus-visible:bg-surface-hover"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="truncate text-[13.5px] font-medium text-ink transition-colors duration-[var(--duration-fast)] group-hover:text-primary-text">
                        {act.title}
                      </div>
                      <div className="text-xs text-ink-muted">{localizeActivityType(act.type)}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="text-xs tabular-nums text-ink-muted">
                        {formatTime(act.occurredAt)}
                      </span>
                      <ChevronRight
                        className="h-4 w-4 text-ink-muted/60 transition-[color,transform] duration-[var(--duration-fast)] group-hover:translate-x-0.5 group-hover:text-ink"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-4">
              <EmptyState
                icon={<Activity className="h-4 w-4" aria-hidden="true" />}
                title="暂无近期活动"
                description="发起一次 AI 对话或运行工作流后，动态将自动显示在此处"
                compact
              />
            </div>
          )}
        </section>

        <section className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold tracking-tight text-ink">服务健康状态</h2>
            {systemStatus.length > 0 ? (
              <span
                className={cn(
                  'font-mono text-xs font-medium tabular-nums',
                  onlineCount === systemStatus.length ? 'text-success' : 'text-warning',
                )}
              >
                {onlineCount}/{systemStatus.length} 在线
              </span>
            ) : null}
          </div>
          {workspaceQuery.isLoading ? (
            <div className="p-4">
              <SkeletonRows rows={4} />
            </div>
          ) : workspaceQuery.isError ? (
            <div className="p-4">
              <ErrorState
                title="健康状态加载失败"
                message={getErrorMessage(workspaceQuery.error, '健康状态加载失败')}
                onRetry={() => void workspaceQuery.refetch()}
                compact
              />
            </div>
          ) : systemStatus.length > 0 ? (
            <ul className="divide-y divide-line">
              {systemStatus.map((item) => {
                const isUp = item.status === 'UP'
                const isDown = item.status === 'DOWN'
                return (
                  <li
                    key={item.key}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          'h-2 w-2 shrink-0 rounded-full',
                          isUp ? 'bg-success' : isDown ? 'bg-danger' : 'bg-warning',
                        )}
                        aria-hidden="true"
                      />
                      <span className="truncate font-medium text-ink">{item.label}</span>
                    </span>
                    <span
                      className={cn(
                        'shrink-0 whitespace-nowrap font-mono text-xs font-medium',
                        isUp ? 'text-success' : isDown ? 'text-danger' : 'text-warning',
                      )}
                    >
                      {isUp ? '正常' : isDown ? '异常' : '未知'}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <div className="p-4">
              <EmptyState
                icon={<Server className="h-4 w-4" aria-hidden="true" />}
                title="暂无状态数据"
                compact
              />
            </div>
          )}
        </section>
      </div>
    </PageShell>
  )
}
