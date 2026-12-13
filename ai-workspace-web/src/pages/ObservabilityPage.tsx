import {
  type AuditLog,
  type LLMCallLog,
  getCostSummary,
  pageAuditLogs,
  pageLLMCallLogs,
} from '@/api/observability'
import {
  Badge,
  DataTable,
  PageHeader,
  PageShell,
  StatStrip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { useState } from 'react'

export function ObservabilityPage() {
  const [callPage, setCallPage] = useState(1)
  const [auditPage, setAuditPage] = useState(1)

  const summaryQuery = useQuery({
    queryKey: ['observability', 'summary'],
    queryFn: () => getCostSummary({}),
  })
  const callsQuery = useQuery({
    queryKey: ['observability', 'calls', callPage],
    queryFn: () => pageLLMCallLogs({ page: callPage, size: 15 }),
  })
  const auditQuery = useQuery({
    queryKey: ['observability', 'audit', auditPage],
    queryFn: () => pageAuditLogs({ page: auditPage, size: 15 }),
  })

  const summary = summaryQuery.data
  const unknownCalls = summary?.unknownCalls ?? 0

  const statItems = [
    { key: 'totalCalls', label: '总调用数', value: summary?.totalCalls ?? '—' },
    {
      key: 'knownTokens',
      label: '已知 Token 总量',
      value: summary ? summary.totalTokens.toLocaleString() : '—',
      hint: unknownCalls > 0 ? `另有 ${unknownCalls} 次调用未采集用量` : undefined,
    },
    {
      key: 'knownCost',
      label: '已知费用 (USD)',
      value: summary ? `$${summary.totalCost.toFixed(4)}` : '—',
      hint: unknownCalls > 0 ? '仅统计已采集用量的调用' : undefined,
    },
    {
      key: 'avgLatency',
      label: '平均延迟',
      value: summary ? `${Math.round(summary.avgLatencyMs ?? summary.avgLatency ?? 0)} ms` : '—',
    },
  ]

  const callColumns: ColumnDef<LLMCallLog>[] = [
    {
      accessorKey: 'module',
      header: '模块',
      cell: ({ row }) => <Badge variant="outline">{row.original.module}</Badge>,
    },
    { accessorKey: 'modelName', header: '模型' },
    {
      accessorKey: 'totalTokens',
      header: 'Token（输入/输出）',
      cell: ({ row }) => {
        const { promptTokens, completionTokens, totalTokens } = row.original
        if (totalTokens === null && promptTokens === null && completionTokens === null) {
          return <span className="text-xs text-ink-muted">未采集</span>
        }
        return (
          <span className="tabular-nums text-xs">
            {totalTokens ?? '—'} ({promptTokens ?? '—'} / {completionTokens ?? '—'})
          </span>
        )
      },
    },
    {
      accessorKey: 'cost',
      header: '费用',
      cell: ({ row }) =>
        row.original.cost === null ? (
          <span className="text-xs text-ink-muted">未采集</span>
        ) : (
          <span className="tabular-nums text-xs">${row.original.cost.toFixed(5)}</span>
        ),
    },
    { accessorKey: 'latencyMs', header: '耗时(ms)' },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => (
        <Badge variant={row.original.status === 'SUCCESS' ? 'success' : 'danger'}>
          {row.original.status}
        </Badge>
      ),
    },
    { accessorKey: 'createTime', header: '时间' },
  ]

  const auditColumns: ColumnDef<AuditLog>[] = [
    { accessorKey: 'action', header: '动作' },
    { accessorKey: 'resourceType', header: '资源类型' },
    {
      accessorKey: 'resourceId',
      header: '资源 ID',
      cell: ({ row }) => row.original.resourceId ?? '—',
    },
    { accessorKey: 'ip', header: '来源 IP', cell: ({ row }) => row.original.ip || '—' },
    { accessorKey: 'createTime', header: '时间' },
  ]

  return (
    <PageShell>
      <PageHeader title="调用观测" description="LLM 调用日志、已知/未知用量成本统计与写操作审计" />

      <StatStrip items={statItems} />

      <Tabs defaultValue="calls">
        <TabsList>
          <TabsTrigger value="calls">LLM 调用日志</TabsTrigger>
          <TabsTrigger value="audit">操作审计</TabsTrigger>
        </TabsList>

        <TabsContent value="calls">
          <DataTable
            columns={callColumns}
            data={callsQuery.data?.records ?? []}
            isLoading={callsQuery.isLoading}
            pagination={{
              page: callPage,
              size: 15,
              total: callsQuery.data?.total ?? 0,
              onPageChange: setCallPage,
            }}
          />
        </TabsContent>

        <TabsContent value="audit">
          <DataTable
            columns={auditColumns}
            data={auditQuery.data?.records ?? []}
            isLoading={auditQuery.isLoading}
            pagination={{
              page: auditPage,
              size: 15,
              total: auditQuery.data?.total ?? 0,
              onPageChange: setAuditPage,
            }}
          />
        </TabsContent>
      </Tabs>
    </PageShell>
  )
}
