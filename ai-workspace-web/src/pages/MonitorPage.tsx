import { getServerInfo, getServiceHealth } from '@/api/monitor'
import {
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
import { cn } from '@/lib/cn'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, Server } from 'lucide-react'

function getUsageTone(percent: number): { bar: string; text: string } {
  if (percent > 85) return { bar: 'bg-danger', text: 'text-danger' }
  if (percent >= 70) return { bar: 'bg-warning', text: 'text-warning' }
  return { bar: 'bg-primary', text: 'text-primary-text' }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  const gb = bytes / 1024 / 1024 / 1024
  if (gb >= 1) return `${gb.toFixed(2)} GB`
  const mb = bytes / 1024 / 1024
  if (mb >= 1) return `${mb.toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

function formatTimeStamp(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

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
  const isFetching = serverQuery.isFetching || healthQuery.isFetching
  const lastUpdatedAt = Math.max(serverQuery.dataUpdatedAt, healthQuery.dataUpdatedAt)

  const cpuPercent = server?.cpu.usedPercent ?? 0
  const memPercent = server?.memory.usedPercent ?? 0

  const statItems = [
    {
      key: 'cpu',
      label: 'CPU 使用率',
      value: server ? `${cpuPercent.toFixed(1)}%` : '—',
      hint: server ? `${server.cpu.cores} 核心` : undefined,
      tone: server
        ? cpuPercent > 85
          ? ('danger' as const)
          : cpuPercent >= 70
            ? ('warning' as const)
            : ('default' as const)
        : ('default' as const),
    },
    {
      key: 'memory',
      label: '内存使用率',
      value: server ? `${memPercent.toFixed(1)}%` : '—',
      hint: server
        ? `${formatBytes(server.memory.used)} / ${formatBytes(server.memory.total)}`
        : undefined,
      tone: server
        ? memPercent > 85
          ? ('danger' as const)
          : memPercent >= 70
            ? ('warning' as const)
            : ('default' as const)
        : ('default' as const),
    },
    {
      key: 'goroutines',
      label: '活跃协程数',
      value: server ? server.runtime.numGoroutine.toLocaleString() : '—',
      hint: server?.runtime.version,
    },
    {
      key: 'os',
      label: '运行环境',
      value: server ? `${server.os.goos}/${server.os.goarch}` : '—',
    },
  ]

  const gauges = server
    ? [
        {
          key: 'cpu',
          label: '主机 CPU 负载',
          percent: Math.min(100, Math.max(0, server.cpu.usedPercent)),
          detail:
            server.cpu.procUsedPercent > 0
              ? `${server.cpu.cores} 核心 · 进程占用 ${server.cpu.procUsedPercent.toFixed(1)}%`
              : server.runtime.heapAlloc > 0
                ? `${server.cpu.cores} 核心 · 进程堆分配 ${formatBytes(server.runtime.heapAlloc)}`
                : `${server.cpu.cores} 核心`,
        },
        {
          key: 'memory',
          label: '系统内存占用',
          percent: Math.min(100, Math.max(0, server.memory.usedPercent)),
          detail: `${formatBytes(server.memory.used)} / ${formatBytes(server.memory.total)}`,
        },
        ...(server.runtime.heapSys > 0
          ? [
              {
                key: 'heap',
                label: '运行时堆内存',
                percent: Math.min(100, Math.max(0, server.runtime.usedPercent)),
                detail: `已分配 ${formatBytes(server.runtime.heapAlloc)} / 系统保留 ${formatBytes(server.runtime.heapSys)}`,
              },
            ]
          : []),
        ...(server.disks ?? []).slice(0, 2).map((disk) => ({
          key: `disk-${disk.path}`,
          label: `磁盘空间 (${disk.path})`,
          percent: Math.min(100, Math.max(0, disk.usedPercent)),
          detail: `${formatBytes(disk.used)} / ${formatBytes(disk.total)}`,
        })),
      ]
    : []

  return (
    <PageShell>
      <PageHeader
        title="系统监控"
        description="Gateway 运行时资源指标与依赖组件实时健康探测（每 15 秒自动刷新）"
        divided
        actions={
          <div className="flex items-center gap-3">
            <span className="text-xs tabular-nums text-ink-muted">
              最后更新：{formatTimeStamp(lastUpdatedAt)}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={isFetching}
              onClick={() => {
                void serverQuery.refetch()
                void healthQuery.refetch()
              }}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')}
                aria-hidden="true"
              />
              {isFetching ? '刷新中…' : '立即刷新'}
            </Button>
          </div>
        }
      />

      {serverQuery.isError ? (
        <ErrorState
          title="服务器指标加载失败"
          message={serverQuery.error instanceof Error ? serverQuery.error.message : null}
          onRetry={() => void serverQuery.refetch()}
        />
      ) : (
        <StatStrip items={statItems} loading={serverQuery.isLoading} skeletonCount={4} />
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>资源水位</CardTitle>
            <CardDescription>
              低于 70% 为正常，70%–85% 需关注，超过 85% 进入高负载告警区间
            </CardDescription>
          </CardHeader>
          <CardContent>
            {serverQuery.isLoading ? (
              <SkeletonRows rows={4} />
            ) : serverQuery.isError ? (
              <ErrorState
                title="资源水位获取失败"
                message={serverQuery.error instanceof Error ? serverQuery.error.message : null}
                onRetry={() => void serverQuery.refetch()}
                compact
              />
            ) : gauges.length === 0 ? (
              <EmptyState title="暂无资源指标" compact />
            ) : (
              <div className="space-y-4">
                {gauges.map((g) => {
                  const tone = getUsageTone(g.percent)
                  return (
                    <div key={g.key} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-ink">{g.label}</span>
                        <span className={cn('font-semibold tabular-nums', tone.text)}>
                          {g.percent.toFixed(1)}%
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        tabIndex={0}
                        aria-label={g.label}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(g.percent)}
                        className="h-2 w-full overflow-hidden rounded-full border border-line bg-surface-subtle"
                      >
                        <div
                          className={cn(
                            'h-full rounded-full transition-[width] duration-[var(--duration-standard)]',
                            tone.bar,
                          )}
                          style={{ width: `${Math.max(g.percent, g.percent > 0 ? 2 : 0)}%` }}
                        />
                      </div>
                      <div className="text-[11px] tabular-nums text-ink-muted">{g.detail}</div>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>依赖服务健康检查</CardTitle>
            <CardDescription>
              Redis、AI Runtime、MinIO、MeiliSearch 等核心依赖连通性
            </CardDescription>
          </CardHeader>
          <CardContent>
            {healthQuery.isLoading ? (
              <SkeletonRows rows={5} />
            ) : healthQuery.isError ? (
              <ErrorState
                title="健康探测失败"
                message={healthQuery.error instanceof Error ? healthQuery.error.message : null}
                onRetry={() => void healthQuery.refetch()}
                compact
              />
            ) : (healthQuery.data ?? []).length === 0 ? (
              <EmptyState
                icon={<Server className="h-4 w-4" aria-hidden="true" />}
                title="暂无依赖探测结果"
                compact
              />
            ) : (
              <div className="divide-y divide-line">
                {(healthQuery.data ?? []).map((svc) => (
                  <div
                    key={svc.name}
                    className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-medium text-ink">{svc.name}</div>
                      <div className="truncate font-mono text-xs text-ink-muted">
                        {svc.target}
                        {svc.message ? ` · ${svc.message}` : ''}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      {svc.status === 'UP' ? (
                        <span className="text-xs tabular-nums text-ink-muted">
                          {svc.latency.toLocaleString()} ms
                        </span>
                      ) : null}
                      <StatusBadge status={svc.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  )
}
