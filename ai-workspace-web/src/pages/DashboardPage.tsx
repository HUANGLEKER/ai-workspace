import { getDashboardStats, getDashboardWorkspace } from '@/api/dashboard'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  PageShell,
  SkeletonRows,
  StatStrip,
  StatusBadge,
} from '@/components/ui'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Activity,
  ArrowRight,
  BookOpen,
  FlaskConical,
  GitBranch,
  MessageSquare,
  RefreshCw,
  Server,
} from 'lucide-react'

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

const QUICK_ACTIONS = [
  {
    to: '/chat',
    title: 'AI 对话',
    description: '发起多轮对话、联网搜索与记忆增强',
    icon: MessageSquare,
  },
  {
    to: '/knowledge/rag',
    title: '知识库问答',
    description: '基于私有知识库检索并溯源引用片段',
    icon: BookOpen,
  },
  {
    to: '/workflow',
    title: '工作流编排',
    description: '可视化编排多节点异步执行与审批流程',
    icon: GitBranch,
  },
  {
    to: '/evaluation/experiment',
    title: '评测实验',
    description: '基于数据集批量评测并对比模型表现',
    icon: FlaskConical,
  },
] as const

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
      ? workspace.kpis.map((k) => ({ key: k.key, label: k.label, value: k.value.toLocaleString() }))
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
            value: stats ? stats.todayTokens.toLocaleString() : '—',
          },
        ]

  const isKpiLoading = workspaceQuery.isLoading && statsQuery.isLoading
  const isRefreshing = workspaceQuery.isFetching || statsQuery.isFetching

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
          <Button variant="outline" size="sm" disabled={isRefreshing} onClick={refetchAll}>
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            刷新数据
          </Button>
        }
      />

      {workspaceQuery.isError && statsQuery.isError ? (
        <ErrorState
          title="工作台指标加载失败"
          message={
            workspaceQuery.error instanceof Error
              ? workspaceQuery.error.message
              : statsQuery.error instanceof Error
                ? statsQuery.error.message
                : null
          }
          onRetry={refetchAll}
        />
      ) : (
        <StatStrip items={kpiItems} loading={isKpiLoading} skeletonCount={4} />
      )}

      <section aria-label="快捷入口" className="space-y-2.5">
        <h2 className="text-xs font-medium text-ink-muted">快捷入口</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {QUICK_ACTIONS.map((item) => {
            const Icon = item.icon
            return (
              <Link
                key={item.to}
                to={item.to}
                className="group flex items-start gap-3 rounded-[var(--radius-panel)] border border-line bg-surface p-3.5 transition-colors duration-[var(--duration-fast)] hover:border-line-strong hover:bg-surface-hover"
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-line bg-surface-subtle text-ink-secondary transition-colors group-hover:border-primary/30 group-hover:bg-accent group-hover:text-accent-fg">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-1 text-sm font-medium text-ink">
                    <span className="truncate">{item.title}</span>
                    <ArrowRight
                      className="h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-primary-text"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="mt-0.5 block line-clamp-1 text-xs text-ink-muted">
                    {item.description}
                  </span>
                </span>
              </Link>
            )
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>近期动态</CardTitle>
            <CardDescription>你最近的会话、文档与工作流活动记录</CardDescription>
          </CardHeader>
          <CardContent>
            {workspaceQuery.isLoading ? (
              <SkeletonRows rows={5} />
            ) : workspaceQuery.isError ? (
              <ErrorState
                title="近期动态加载失败"
                message={
                  workspaceQuery.error instanceof Error ? workspaceQuery.error.message : null
                }
                onRetry={() => void workspaceQuery.refetch()}
                compact
              />
            ) : workspace?.activities && workspace.activities.length > 0 ? (
              <ul className="divide-y divide-line">
                {workspace.activities.map((act) => (
                  <li
                    key={`${act.type}-${act.resourceId}-${act.occurredAt}`}
                    className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="truncate text-sm font-medium text-ink">{act.title}</div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                        <Badge variant="secondary">{localizeActivityType(act.type)}</Badge>
                        <span className="tabular-nums">{act.occurredAt}</span>
                      </div>
                    </div>
                    <Link
                      to={act.path}
                      className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium text-primary-text transition-colors hover:bg-accent"
                    >
                      打开
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={<Activity className="h-4 w-4" aria-hidden="true" />}
                title="暂无近期活动"
                description="发起一次 AI 对话或运行工作流后，动态将自动显示在此处"
                compact
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>服务健康状态</CardTitle>
            <CardDescription>Gateway 与 AI Runtime 运行状态</CardDescription>
          </CardHeader>
          <CardContent>
            {workspaceQuery.isLoading ? (
              <SkeletonRows rows={4} />
            ) : workspaceQuery.isError ? (
              <ErrorState
                title="健康状态加载失败"
                message={
                  workspaceQuery.error instanceof Error ? workspaceQuery.error.message : null
                }
                onRetry={() => void workspaceQuery.refetch()}
                compact
              />
            ) : workspace?.systemStatus && workspace.systemStatus.length > 0 ? (
              <div className="divide-y divide-line">
                {workspace.systemStatus.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0"
                  >
                    <span className="truncate font-medium text-ink">{item.label}</span>
                    <StatusBadge
                      status={item.status}
                      label={item.status === 'UNKNOWN' ? '未知' : undefined}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={<Server className="h-4 w-4" aria-hidden="true" />}
                title="暂无状态数据"
                compact
              />
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  )
}
