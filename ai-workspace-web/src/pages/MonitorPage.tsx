import { getServerInfo, getServiceHealth } from '@/api/monitor'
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
import { RefreshCw } from 'lucide-react'

export function MonitorPage() {
  const serverQuery = useQuery({
    queryKey: ['monitor', 'server'],
    queryFn: getServerInfo,
    refetchInterval: 15_000,
  })

  const healthQuery = useQuery({
    queryKey: ['monitor', 'health'],
    queryFn: getServiceHealth,
    refetchInterval: 15_000,
  })

  const server = serverQuery.data
  const statItems = [
    {
      key: 'cpu',
      label: 'CPU 使用率',
      value: server ? `${server.cpu.usedPercent.toFixed(1)}%` : '—',
      hint: server ? `${server.cpu.cores} 核心` : undefined,
    },
    {
      key: 'memory',
      label: '内存使用率',
      value: server ? `${server.memory.usedPercent.toFixed(1)}%` : '—',
    },
    {
      key: 'goroutines',
      label: 'Goroutines',
      value: server?.runtime.numGoroutine ?? '—',
      hint: server?.runtime.version,
    },
    {
      key: 'os',
      label: '运行环境',
      value: server ? `${server.os.goos}/${server.os.goarch}` : '—',
    },
  ]

  return (
    <PageShell>
      <PageHeader
        title="系统监控"
        description="Gateway 运行时资源指标与依赖组件实时健康探测（每 15s 自动刷新）"
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void serverQuery.refetch()
              void healthQuery.refetch()
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            立即刷新
          </Button>
        }
      />

      <StatStrip items={statItems} />

      <Card>
        <CardHeader>
          <CardTitle>依赖服务健康检查</CardTitle>
          <CardDescription>Redis、AI Runtime、MinIO、MeiliSearch 等核心依赖连通性</CardDescription>
        </CardHeader>
        <CardContent>
          {healthQuery.isLoading ? (
            <div className="py-6 text-center text-sm text-ink-muted">正在探测…</div>
          ) : (
            <div className="divide-y divide-line">
              {(healthQuery.data ?? []).map((svc) => (
                <div key={svc.name} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink">{svc.name}</div>
                    <div className="truncate font-mono text-xs text-ink-muted">
                      {svc.target} {svc.message ? `· ${svc.message}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {svc.status === 'UP' ? (
                      <span className="text-xs tabular-nums text-ink-muted">{svc.latency} ms</span>
                    ) : null}
                    <Badge variant={svc.status === 'UP' ? 'success' : 'danger'}>{svc.status}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </PageShell>
  )
}
