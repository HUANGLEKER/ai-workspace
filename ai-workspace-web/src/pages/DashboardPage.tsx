import { getDashboardStats, getDashboardWorkspace } from '@/api/dashboard'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  PageHeader,
  PageShell,
  StatStrip,
} from '@/components/ui'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowRight, RefreshCw } from 'lucide-react'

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
          { key: 'todaySessions', label: '今日会话', value: stats?.todaySessions ?? '—' },
          { key: 'kbCount', label: '知识库', value: stats?.kbCount ?? '—' },
          { key: 'docCount', label: '文档总数', value: stats?.docCount ?? '—' },
          {
            key: 'todayTokens',
            label: '今日 Token',
            value: stats ? stats.todayTokens.toLocaleString() : '—',
          },
        ]

  const isRefreshing = workspaceQuery.isFetching || statsQuery.isFetching

  return (
    <PageShell>
      <PageHeader
        title="工作台概览"
        description="统一管理 AI 对话、知识库、Agent 智能体与自动化工作流"
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={isRefreshing}
            onClick={() => {
              void workspaceQuery.refetch()
              void statsQuery.refetch()
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            刷新数据
          </Button>
        }
      />

      <StatStrip items={kpiItems} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>近期动态</CardTitle>
            <CardDescription>你最近的会话、文档与工作流活动记录</CardDescription>
          </CardHeader>
          <CardContent>
            {workspaceQuery.isLoading ? (
              <div className="py-8 text-center text-sm text-ink-muted">正在加载工作台数据…</div>
            ) : workspace?.activities && workspace.activities.length > 0 ? (
              <ul className="divide-y divide-line">
                {workspace.activities.map((act) => (
                  <li
                    key={`${act.type}-${act.resourceId}-${act.occurredAt}`}
                    className="flex items-center justify-between gap-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-ink">{act.title}</div>
                      <div className="text-xs text-ink-muted">
                        {act.type} · {act.occurredAt}
                      </div>
                    </div>
                    <Link
                      to={act.path}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      打开 <ArrowRight className="h-3 w-3" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="py-8 text-center text-sm text-ink-muted">暂无近期活动</div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>服务健康状态</CardTitle>
            <CardDescription>Gateway 与 AI Runtime 运行状态</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {workspace?.systemStatus && workspace.systemStatus.length > 0 ? (
              workspace.systemStatus.map((item) => (
                <div key={item.key} className="flex items-center justify-between text-sm">
                  <span className="text-ink">{item.label}</span>
                  <Badge
                    variant={
                      item.status === 'UP'
                        ? 'success'
                        : item.status === 'DOWN'
                          ? 'danger'
                          : 'secondary'
                    }
                  >
                    {item.status}
                  </Badge>
                </div>
              ))
            ) : (
              <div className="text-sm text-ink-muted">暂无状态数据</div>
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  )
}
