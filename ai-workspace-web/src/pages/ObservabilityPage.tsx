import {
  type AuditLog,
  type CostSummaryBucket,
  type LLMCallLog,
  type ModelPrice,
  getCostSummary,
  getModelRanking,
  listModelPrices,
  pageAuditLogs,
  pageLLMCallLogs,
  saveModelPrice,
} from '@/api/observability'
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  PageHeader,
  PageShell,
  StatStrip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus } from 'lucide-react'
import { useMemo, useState } from 'react'

/** Convert YYYY-MM-DD local dates to RFC3339 [from, to) half-open boundaries to avoid UTC day drift. */
function buildTimeRange(fromDate: string, toDate: string): { from?: string; to?: string } {
  const result: { from?: string; to?: string } = {}
  if (fromDate) {
    const start = new Date(`${fromDate}T00:00:00`)
    if (!Number.isNaN(start.getTime())) result.from = start.toISOString()
  }
  if (toDate) {
    const end = new Date(`${toDate}T00:00:00`)
    if (!Number.isNaN(end.getTime())) {
      end.setDate(end.getDate() + 1)
      result.to = end.toISOString()
    }
  }
  return result
}

export function ObservabilityPage() {
  const qc = useQueryClient()
  const [callPage, setCallPage] = useState(1)
  const [auditPage, setAuditPage] = useState(1)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [priceOpen, setPriceOpen] = useState(false)
  const [priceForm, setPriceForm] = useState({
    provider: 'openai',
    modelName: '',
    inputPricePer1k: '0.001',
    outputPricePer1k: '0.002',
    currency: 'USD',
  })

  const timeRange = useMemo(() => buildTimeRange(fromDate, toDate), [fromDate, toDate])

  const summaryQuery = useQuery({
    queryKey: ['observability', 'summary', timeRange],
    queryFn: () => getCostSummary(timeRange),
  })
  const rankingQuery = useQuery({
    queryKey: ['observability', 'ranking', timeRange],
    queryFn: () => getModelRanking(timeRange),
  })
  const callsQuery = useQuery({
    queryKey: ['observability', 'calls', callPage, timeRange],
    queryFn: () => pageLLMCallLogs({ page: callPage, size: 15, ...timeRange }),
  })
  const auditQuery = useQuery({
    queryKey: ['observability', 'audit', auditPage, timeRange],
    queryFn: () => pageAuditLogs({ page: auditPage, size: 15, ...timeRange }),
  })
  const pricesQuery = useQuery({
    queryKey: ['observability', 'prices'],
    queryFn: listModelPrices,
  })

  const savePriceMutation = useMutation({
    mutationFn: () =>
      saveModelPrice({
        provider: priceForm.provider.trim(),
        modelName: priceForm.modelName.trim(),
        inputPricePer1k: Number(priceForm.inputPricePer1k),
        outputPricePer1k: Number(priceForm.outputPricePer1k),
        currency: priceForm.currency.trim() || 'USD',
      }),
    onSuccess: () => {
      setPriceOpen(false)
      toast.success('模型单价已保存')
      void qc.invalidateQueries({ queryKey: ['observability', 'prices'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存失败'),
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

  const rankingColumns: ColumnDef<CostSummaryBucket>[] = [
    { accessorKey: 'modelName', header: '模型', cell: ({ row }) => row.original.modelName || '—' },
    { accessorKey: 'totalCalls', header: '调用次数' },
    {
      accessorKey: 'unknownCalls',
      header: '未采集用量次数',
      cell: ({ row }) => row.original.unknownCalls ?? 0,
    },
    {
      accessorKey: 'totalTokens',
      header: '已知 Token',
      cell: ({ row }) => row.original.totalTokens.toLocaleString(),
    },
    {
      accessorKey: 'totalCost',
      header: '已知费用',
      cell: ({ row }) => `$${row.original.totalCost.toFixed(4)}`,
    },
    {
      accessorKey: 'avgLatency',
      header: '平均延迟(ms)',
      cell: ({ row }) => Math.round(row.original.avgLatency),
    },
  ]

  const priceColumns: ColumnDef<ModelPrice>[] = [
    { accessorKey: 'provider', header: 'Provider' },
    { accessorKey: 'modelName', header: '模型名称' },
    { accessorKey: 'inputPricePer1k', header: '输入单价 / 1k' },
    { accessorKey: 'outputPricePer1k', header: '输出单价 / 1k' },
    { accessorKey: 'currency', header: '币种' },
    {
      id: 'edit',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setPriceForm({
              provider: row.original.provider,
              modelName: row.original.modelName,
              inputPricePer1k: String(row.original.inputPricePer1k),
              outputPricePer1k: String(row.original.outputPricePer1k),
              currency: row.original.currency || 'USD',
            })
            setPriceOpen(true)
          }}
        >
          编辑
        </Button>
      ),
    },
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
      <PageHeader
        title="调用观测"
        description="LLM 调用日志、模型排行、单价配置与操作审计（按本地时区 RFC3339 半开区间统计）"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label="开始日期"
              className="h-8 w-36 text-xs"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value)
                setCallPage(1)
                setAuditPage(1)
              }}
            />
            <span className="text-xs text-ink-muted">至</span>
            <Input
              type="date"
              aria-label="结束日期"
              className="h-8 w-36 text-xs"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value)
                setCallPage(1)
                setAuditPage(1)
              }}
            />
            {fromDate || toDate ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFromDate('')
                  setToDate('')
                }}
              >
                重置
              </Button>
            ) : null}
          </div>
        }
      />

      <StatStrip items={statItems} />

      <Tabs defaultValue="calls">
        <TabsList>
          <TabsTrigger value="calls">LLM 调用日志</TabsTrigger>
          <TabsTrigger value="ranking">模型排行</TabsTrigger>
          <TabsTrigger value="prices">模型定价</TabsTrigger>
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

        <TabsContent value="ranking">
          <DataTable
            columns={rankingColumns}
            data={rankingQuery.data ?? []}
            isLoading={rankingQuery.isLoading}
          />
        </TabsContent>

        <TabsContent value="prices" className="space-y-3">
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => {
                setPriceForm({
                  provider: 'openai',
                  modelName: '',
                  inputPricePer1k: '0.001',
                  outputPricePer1k: '0.002',
                  currency: 'USD',
                })
                setPriceOpen(true)
              }}
            >
              <Plus className="h-4 w-4" />
              配置模型单价
            </Button>
          </div>
          <DataTable
            columns={priceColumns}
            data={pricesQuery.data ?? []}
            isLoading={pricesQuery.isLoading}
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

      <Dialog open={priceOpen} onOpenChange={setPriceOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>配置模型单价</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="pr-provider" className="text-xs font-medium">
                  Provider
                </label>
                <Input
                  id="pr-provider"
                  value={priceForm.provider}
                  onChange={(e) => setPriceForm((f) => ({ ...f, provider: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="pr-model" className="text-xs font-medium">
                  模型名称
                </label>
                <Input
                  id="pr-model"
                  value={priceForm.modelName}
                  onChange={(e) => setPriceForm((f) => ({ ...f, modelName: e.target.value }))}
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="pr-in" className="text-xs font-medium">
                  输入 / 1k
                </label>
                <Input
                  id="pr-in"
                  type="number"
                  step="0.0001"
                  value={priceForm.inputPricePer1k}
                  onChange={(e) => setPriceForm((f) => ({ ...f, inputPricePer1k: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="pr-out" className="text-xs font-medium">
                  输出 / 1k
                </label>
                <Input
                  id="pr-out"
                  type="number"
                  step="0.0001"
                  value={priceForm.outputPricePer1k}
                  onChange={(e) =>
                    setPriceForm((f) => ({ ...f, outputPricePer1k: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="pr-cur" className="text-xs font-medium">
                  币种
                </label>
                <Input
                  id="pr-cur"
                  value={priceForm.currency}
                  onChange={(e) => setPriceForm((f) => ({ ...f, currency: e.target.value }))}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPriceOpen(false)}>
              取消
            </Button>
            <Button
              disabled={savePriceMutation.isPending}
              onClick={() => savePriceMutation.mutate()}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
