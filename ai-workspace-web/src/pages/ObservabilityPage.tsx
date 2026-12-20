import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { BarChart3, Pencil, Plus, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  type AuditLog,
  type CostSummaryBucket,
  type CurrencyCost,
  getCostSummary,
  getModelRanking,
  type LLMCallLog,
  listModelPrices,
  type ModelPrice,
  pageAuditLogs,
  pageLLMCallLogs,
  saveModelPrice,
} from '@/api/observability'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DataTable,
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
  PageHeader,
  PageShell,
  PageToolbar,
  SegmentedControl,
  SkeletonRows,
  StatStrip,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/stores/auth'
import { formatTime, formatTokenCount, getErrorMessage } from '@/utils/format'

type DatePreset = 'all' | 'today' | '7d' | '30d' | 'custom'
type RankingMetric = 'cost' | 'tokens' | 'calls'
type ObservabilityTab = 'calls' | 'ranking' | 'prices' | 'audit'

const DATE_PRESET_OPTIONS = [
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'all', label: '全部' },
] as const

const RANKING_METRIC_OPTIONS = [
  { value: 'cost', label: '按费用' },
  { value: 'tokens', label: '按 Token' },
  { value: 'calls', label: '按调用数' },
] as const

function formatCurrencyAmount(amount: number, currency?: string, digits = 4): string {
  const code = (currency || 'USD').toUpperCase()
  const formatted = amount.toFixed(digits)
  if (code === 'USD') return `$${formatted}`
  if (code === 'CNY') return `¥${formatted}`
  if (code === 'EUR') return `€${formatted}`
  return `${code} ${formatted}`
}

function formatCostSummary(
  item: { totalCost: number | null; currency?: string; costsByCurrency?: CurrencyCost[] },
  digits = 4,
): string {
  if (item.costsByCurrency && item.costsByCurrency.length > 0) {
    return item.costsByCurrency
      .map((entry) => formatCurrencyAmount(entry.totalCost, entry.currency, digits))
      .join(' + ')
  }
  if (item.totalCost === null) return '多币种'
  return formatCurrencyAmount(item.totalCost, item.currency, digits)
}

function formatLocalDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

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
  const isAdmin = useAuthStore((s) => s.isAdmin)
  const [activeTab, setActiveTab] = useState<ObservabilityTab>('calls')
  const [callPage, setCallPage] = useState(1)
  const [auditPage, setAuditPage] = useState(1)
  const [preset, setPreset] = useState<DatePreset>('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [rankingMetric, setRankingMetric] = useState<RankingMetric>('cost')
  const [priceOpen, setPriceOpen] = useState(false)
  const [priceErrors, setPriceErrors] = useState<{
    provider?: string
    modelName?: string
    inputPricePer1k?: string
    outputPricePer1k?: string
  }>({})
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
    enabled: activeTab === 'ranking',
  })
  const callsQuery = useQuery({
    queryKey: ['observability', 'calls', callPage, timeRange],
    queryFn: () => pageLLMCallLogs({ page: callPage, size: 15, ...timeRange }),
    enabled: activeTab === 'calls',
  })
  const auditQuery = useQuery({
    queryKey: ['observability', 'audit', auditPage, timeRange],
    queryFn: () => pageAuditLogs({ page: auditPage, size: 15, ...timeRange }),
    enabled: activeTab === 'audit',
  })
  const pricesQuery = useQuery({
    queryKey: ['observability', 'prices'],
    queryFn: listModelPrices,
    enabled: activeTab === 'prices',
  })

  const savePriceMutation = useMutation({
    mutationFn: () =>
      saveModelPrice({
        provider: priceForm.provider.trim(),
        modelName: priceForm.modelName.trim(),
        inputPricePer1k: Number(priceForm.inputPricePer1k.trim()),
        outputPricePer1k: Number(priceForm.outputPricePer1k.trim()),
        currency: priceForm.currency.trim() || 'USD',
      }),
    onSuccess: () => {
      setPriceOpen(false)
      toast.success('模型单价已保存')
      void qc.invalidateQueries({ queryKey: ['observability', 'prices'] })
    },
    onError: (err) => toast.error(getErrorMessage(err, '保存失败')),
  })

  function applyPreset(next: Exclude<DatePreset, 'custom'>) {
    setPreset(next)
    setCallPage(1)
    setAuditPage(1)
    if (next === 'all') {
      setFromDate('')
      setToDate('')
      return
    }
    const today = new Date()
    const start = new Date(today)
    if (next === '7d') start.setDate(today.getDate() - 6)
    if (next === '30d') start.setDate(today.getDate() - 29)
    setFromDate(formatLocalDate(start))
    setToDate(formatLocalDate(today))
  }

  function handleRefreshActive() {
    void summaryQuery.refetch()
    if (activeTab === 'calls') void callsQuery.refetch()
    else if (activeTab === 'ranking') void rankingQuery.refetch()
    else if (activeTab === 'prices') void pricesQuery.refetch()
    else if (activeTab === 'audit') void auditQuery.refetch()
  }

  const isRefreshing =
    summaryQuery.isFetching ||
    (activeTab === 'calls' && callsQuery.isFetching) ||
    (activeTab === 'ranking' && rankingQuery.isFetching) ||
    (activeTab === 'prices' && pricesQuery.isFetching) ||
    (activeTab === 'audit' && auditQuery.isFetching)

  function handleSavePrice() {
    const nextErrors: typeof priceErrors = {}
    if (!priceForm.provider.trim()) nextErrors.provider = '请输入 Provider'
    if (!priceForm.modelName.trim()) nextErrors.modelName = '请输入模型名称'
    const rawIn = priceForm.inputPricePer1k.trim()
    const rawOut = priceForm.outputPricePer1k.trim()
    const inVal = Number(rawIn)
    const outVal = Number(rawOut)
    if (!rawIn || Number.isNaN(inVal) || !Number.isFinite(inVal) || inVal < 0) {
      nextErrors.inputPricePer1k = '请输入有效的非负数值'
    }
    if (!rawOut || Number.isNaN(outVal) || !Number.isFinite(outVal) || outVal < 0) {
      nextErrors.outputPricePer1k = '请输入有效的非负数值'
    }
    setPriceErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    savePriceMutation.mutate()
  }

  const summary = summaryQuery.data
  const unknownCalls = summary?.unknownCalls ?? 0
  const usageUnknownCalls = summary?.usageUnknownCalls ?? 0
  const priceUnknownCalls = summary?.priceUnknownCalls ?? 0

  const statItems = [
    {
      key: 'totalCalls',
      label: '总调用数',
      value: summary ? summary.totalCalls.toLocaleString() : '—',
      hint:
        summary && summary.errorCalls > 0
          ? `失败 ${summary.errorCalls.toLocaleString()} 次`
          : undefined,
    },
    {
      key: 'knownTokens',
      label: '已知 Token 总量',
      value: summary ? summary.totalTokens.toLocaleString() : '—',
      hint:
        usageUnknownCalls > 0
          ? `另有 ${usageUnknownCalls.toLocaleString()} 次未采集用量`
          : undefined,
    },
    {
      key: 'knownCost',
      label: summary?.mixedCurrency
        ? '已知费用（多币种）'
        : `已知费用 (${summary?.currency || 'USD'})`,
      value: summary ? formatCostSummary(summary, 4) : '—',
      hint:
        priceUnknownCalls > 0 || usageUnknownCalls > 0
          ? '仅统计已采集用量且已配置定价的调用'
          : undefined,
    },
    {
      key: 'avgLatency',
      label: '平均延迟',
      value: summary
        ? `${Math.round(summary.avgLatencyMs ?? summary.avgLatency ?? 0).toLocaleString()} ms`
        : '—',
    },
  ]

  const rankingCurrencies = useMemo(() => {
    const set = new Set<string>()
    for (const row of rankingQuery.data ?? []) {
      for (const entry of row.costsByCurrency ?? []) {
        set.add(entry.currency.toUpperCase())
      }
    }
    return set
  }, [rankingQuery.data])
  const rankingMixedCurrency = rankingMetric === 'cost' && rankingCurrencies.size > 1

  const rankingBreakdown = useMemo(() => {
    const rows = rankingQuery.data ?? []
    const getVal = (bucket: CostSummaryBucket) =>
      rankingMetric === 'cost'
        ? (bucket.totalCost ?? 0)
        : rankingMetric === 'tokens'
          ? bucket.totalTokens
          : bucket.totalCalls
    const sorted = [...rows].sort((a, b) => getVal(b) - getVal(a))
    const total = sorted.reduce((acc, item) => acc + Math.max(0, getVal(item)), 0)
    return { items: sorted.slice(0, 8), total }
  }, [rankingQuery.data, rankingMetric])

  const callColumns = useMemo<ColumnDef<LLMCallLog>[]>(
    () => [
      {
        accessorKey: 'module',
        header: '模块',
        cell: ({ row }) => (
          <Badge variant="outline" className="whitespace-nowrap">
            {row.original.module}
          </Badge>
        ),
      },
      {
        accessorKey: 'modelName',
        header: '模型',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-ink">{row.original.modelName}</span>
        ),
      },
      {
        accessorKey: 'totalTokens',
        header: 'Token（输入/输出）',
        cell: ({ row }) => {
          const { promptTokens, completionTokens, totalTokens } = row.original
          if (totalTokens === null && promptTokens === null && completionTokens === null) {
            return <span className="whitespace-nowrap text-xs text-ink-muted">未采集</span>
          }
          return (
            <span className="whitespace-nowrap tabular-nums text-xs text-ink-secondary">
              {formatTokenCount(totalTokens)} ({formatTokenCount(promptTokens)} /{' '}
              {formatTokenCount(completionTokens)})
            </span>
          )
        },
      },
      {
        accessorKey: 'cost',
        header: () => <span className="whitespace-nowrap">预估成本</span>,
        cell: ({ row }) =>
          row.original.cost === null ? (
            <span className="whitespace-nowrap text-xs text-ink-muted">未采集</span>
          ) : (
            <span className="whitespace-nowrap font-mono tabular-nums text-xs">
              {formatCurrencyAmount(row.original.cost, row.original.currency, 5)}
            </span>
          ),
      },
      {
        accessorKey: 'latencyMs',
        header: () => <span className="whitespace-nowrap">耗时(ms)</span>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-xs text-ink-secondary">
            {row.original.latencyMs.toLocaleString()}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: '状态',
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: 'createTime',
        header: '时间',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-xs text-ink-muted">
            {formatTime(row.original.createTime)}
          </span>
        ),
      },
    ],
    [],
  )

  const rankingColumns = useMemo<ColumnDef<CostSummaryBucket>[]>(
    () => [
      {
        accessorKey: 'modelName',
        header: '模型',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-ink">
            {row.original.modelName || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'totalCalls',
        header: () => <span className="whitespace-nowrap">调用次数</span>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.totalCalls.toLocaleString()}
          </span>
        ),
      },
      {
        accessorKey: 'usageUnknownCalls',
        header: () => <span className="whitespace-nowrap">未采集用量</span>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-ink-secondary">
            {(row.original.usageUnknownCalls ?? 0).toLocaleString()}
          </span>
        ),
      },
      {
        accessorKey: 'totalTokens',
        header: () => <span className="whitespace-nowrap">已知 Token</span>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.totalTokens.toLocaleString()}
          </span>
        ),
      },
      {
        accessorKey: 'totalCost',
        header: () => <span className="whitespace-nowrap">预估成本</span>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap font-mono tabular-nums text-xs">
            {formatCostSummary(row.original, 4)}
          </span>
        ),
      },
      {
        accessorKey: 'avgLatency',
        header: () => <span className="whitespace-nowrap">平均延迟</span>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-ink-secondary">
            {Math.round(row.original.avgLatency).toLocaleString()} ms
          </span>
        ),
      },
    ],
    [],
  )

  const priceColumns = useMemo<ColumnDef<ModelPrice>[]>(
    () => [
      {
        accessorKey: 'provider',
        header: 'Provider',
        cell: ({ row }) => <Badge variant="outline">{row.original.provider}</Badge>,
      },
      {
        accessorKey: 'modelName',
        header: '模型名称',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-ink">{row.original.modelName}</span>
        ),
      },
      {
        accessorKey: 'inputPricePer1k',
        header: () => <span className="whitespace-nowrap">输入单价 / 1k</span>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap font-mono tabular-nums text-xs">
            {row.original.inputPricePer1k}
          </span>
        ),
      },
      {
        accessorKey: 'outputPricePer1k',
        header: () => <span className="whitespace-nowrap">输出单价 / 1k</span>,
        cell: ({ row }) => (
          <span className="whitespace-nowrap font-mono tabular-nums text-xs">
            {row.original.outputPricePer1k}
          </span>
        ),
      },
      {
        accessorKey: 'currency',
        header: '币种',
        cell: ({ row }) => <Badge variant="secondary">{row.original.currency || 'USD'}</Badge>,
      },
      ...(isAdmin
        ? [
            {
              id: 'edit',
              header: '操作',
              enableSorting: false,
              cell: ({ row }: { row: { original: ModelPrice } }) => (
                <Tooltip content="编辑单价">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`编辑模型单价 ${row.original.modelName}`}
                    className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                    onClick={() => {
                      setPriceErrors({})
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
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </Tooltip>
              ),
            } satisfies ColumnDef<ModelPrice>,
          ]
        : []),
    ],
    [isAdmin],
  )

  const auditColumns = useMemo<ColumnDef<AuditLog>[]>(
    () => [
      {
        accessorKey: 'action',
        header: '动作',
        cell: ({ row }) => <Badge variant="outline">{row.original.action}</Badge>,
      },
      {
        accessorKey: 'resourceType',
        header: '资源类型',
        cell: ({ row }) => (
          <span className="text-xs text-ink-secondary">{row.original.resourceType}</span>
        ),
      },
      {
        accessorKey: 'resourceId',
        header: '资源 ID',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-ink-muted">
            {row.original.resourceId ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'ip',
        header: '来源 IP',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-muted">{row.original.ip || '—'}</span>
        ),
      },
      {
        accessorKey: 'createTime',
        header: '时间',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-xs text-ink-muted">
            {formatTime(row.original.createTime)}
          </span>
        ),
      },
    ],
    [],
  )

  return (
    <PageShell>
      <PageHeader
        title="调用观测"
        description="LLM 调用日志、模型排行、单价配置与操作审计（按本地时区半开时间区间统计）"
        divided
      />

      <PageToolbar
        left={
          <SegmentedControl
            ariaLabel="统计时间区间"
            options={DATE_PRESET_OPTIONS}
            value={preset === 'custom' ? '' : preset}
            onValueChange={(next) => applyPreset(next as Exclude<DatePreset, 'custom'>)}
          />
        }
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              size="sm"
              aria-label="开始日期"
              className="w-36 tabular-nums"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value)
                setPreset(e.target.value || toDate ? 'custom' : 'all')
                setCallPage(1)
                setAuditPage(1)
              }}
            />
            <span className="text-xs text-ink-muted">至</span>
            <Input
              type="date"
              size="sm"
              aria-label="结束日期"
              className="w-36 tabular-nums"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value)
                setPreset(fromDate || e.target.value ? 'custom' : 'all')
                setCallPage(1)
                setAuditPage(1)
              }}
            />
            {fromDate || toDate ? (
              <Button variant="ghost" size="sm" onClick={() => applyPreset('all')}>
                重置
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={isRefreshing}
              onClick={handleRefreshActive}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')}
                aria-hidden="true"
              />
              刷新
            </Button>
          </div>
        }
      />

      {summaryQuery.isError ? (
        <ErrorState
          title="调用汇总加载失败"
          message={getErrorMessage(summaryQuery.error, '调用汇总加载失败')}
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : (
        <StatStrip items={statItems} loading={summaryQuery.isLoading} skeletonCount={4} />
      )}

      {unknownCalls > 0 ? (
        <InlineAlert variant="warning" className="py-2">
          当前窗口有{' '}
          <span className="font-semibold tabular-nums text-ink">
            {unknownCalls.toLocaleString()}
          </span>{' '}
          次调用缺少完整费用信息（其中未采集用量{' '}
          <span className="font-semibold tabular-nums text-ink">
            {usageUnknownCalls.toLocaleString()}
          </span>{' '}
          次，未配置定价{' '}
          <span className="font-semibold tabular-nums text-ink">
            {priceUnknownCalls.toLocaleString()}
          </span>{' '}
          次），上方 Token 与费用仅代表已知部分。
        </InlineAlert>
      ) : null}

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as ObservabilityTab)}>
        <TabsList variant="underline">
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
            isError={callsQuery.isError}
            error={callsQuery.error ? getErrorMessage(callsQuery.error, '调用日志加载失败') : null}
            onRetry={() => void callsQuery.refetch()}
            emptyTitle="暂无调用记录"
            emptyDescription="当前时间范围内没有记录到 LLM 调用日志"
            pagination={{
              page: callPage,
              size: 15,
              total: callsQuery.data?.total ?? 0,
              onPageChange: setCallPage,
            }}
          />
        </TabsContent>

        <TabsContent value="ranking" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div>
                <CardTitle>模型用量占比分布</CardTitle>
                <CardDescription>
                  {rankingMetric === 'calls'
                    ? '按当前筛选区间展示各模型占比（按调用次数统计）'
                    : '按当前筛选区间展示各模型占比（仅统计已采集用量）'}
                </CardDescription>
              </div>
              <SegmentedControl
                ariaLabel="模型排行指标维度"
                options={RANKING_METRIC_OPTIONS}
                value={rankingMetric}
                onValueChange={(next) => setRankingMetric(next as RankingMetric)}
              />
            </CardHeader>
            <CardContent>
              {rankingQuery.isLoading ? (
                <SkeletonRows rows={4} />
              ) : rankingQuery.isError ? (
                <ErrorState
                  title="模型分布加载失败"
                  message={getErrorMessage(rankingQuery.error, '模型分布加载失败')}
                  onRetry={() => void rankingQuery.refetch()}
                  compact
                />
              ) : rankingBreakdown.items.length === 0 ? (
                <EmptyState
                  icon={<BarChart3 className="h-4 w-4" aria-hidden="true" />}
                  title="暂无模型排行数据"
                  compact
                />
              ) : rankingMixedCurrency ? (
                <InlineAlert variant="info">
                  当前模型排行包含多种计价币种，无法跨币种直接计算费用占比，请查看下方表格中的分币种小计或切换至「按
                  Token / 按调用数」。
                </InlineAlert>
              ) : (
                <div className="space-y-3">
                  {rankingBreakdown.items.map((item) => {
                    const value =
                      rankingMetric === 'cost'
                        ? (item.totalCost ?? 0)
                        : rankingMetric === 'tokens'
                          ? item.totalTokens
                          : item.totalCalls
                    const pct =
                      rankingBreakdown.total > 0
                        ? Math.min(100, (value / rankingBreakdown.total) * 100)
                        : 0
                    const formattedValue =
                      rankingMetric === 'cost'
                        ? formatCostSummary(item, 4)
                        : rankingMetric === 'tokens'
                          ? `${item.totalTokens.toLocaleString()} Token`
                          : `${item.totalCalls.toLocaleString()} 次`

                    return (
                      <div key={item.modelName || 'unknown'} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-mono font-medium text-ink">
                            {item.modelName || '未命名模型'}
                          </span>
                          <span className="shrink-0 tabular-nums text-ink-secondary">
                            {formattedValue} · {pct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-[var(--radius-xs)] bg-surface-subtle">
                          <div
                            className="h-full rounded-[var(--radius-xs)] bg-primary transition-[width] duration-[var(--duration-standard)]"
                            style={{ width: `${Math.max(pct, value > 0 ? 2 : 0)}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <DataTable
            columns={rankingColumns}
            data={rankingQuery.data ?? []}
            isLoading={rankingQuery.isLoading}
            isError={rankingQuery.isError}
            error={
              rankingQuery.error ? getErrorMessage(rankingQuery.error, '排行数据加载失败') : null
            }
            onRetry={() => void rankingQuery.refetch()}
            emptyTitle="暂无排行数据"
          />
        </TabsContent>

        <TabsContent value="prices" className="space-y-3">
          <PageToolbar
            left={
              <span className="text-xs text-ink-muted">
                配置每千 Token 输入/输出单价以自动估算已知调用费用
              </span>
            }
            right={
              isAdmin ? (
                <Button
                  size="sm"
                  onClick={() => {
                    setPriceErrors({})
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
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  配置模型单价
                </Button>
              ) : null
            }
          />
          <DataTable
            columns={priceColumns}
            data={pricesQuery.data ?? []}
            isLoading={pricesQuery.isLoading}
            isError={pricesQuery.isError}
            error={
              pricesQuery.error ? getErrorMessage(pricesQuery.error, '模型定价加载失败') : null
            }
            onRetry={() => void pricesQuery.refetch()}
            emptyTitle="暂无模型定价"
            emptyDescription={
              isAdmin ? '点击右上角「配置模型单价」新增计费规则' : '暂无已配置的模型计费规则'
            }
          />
        </TabsContent>

        <TabsContent value="audit">
          <DataTable
            columns={auditColumns}
            data={auditQuery.data?.records ?? []}
            isLoading={auditQuery.isLoading}
            isError={auditQuery.isError}
            error={auditQuery.error ? getErrorMessage(auditQuery.error, '审计日志加载失败') : null}
            onRetry={() => void auditQuery.refetch()}
            emptyTitle="暂无审计日志"
            emptyDescription="当前时间范围内未记录到写操作审计事件"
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
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>配置模型单价</DialogTitle>
            <DialogDescription>按每 1,000 Token 设置模型输入与输出参考单价</DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField
                label="Provider"
                htmlFor="pr-provider"
                required
                error={priceErrors.provider}
              >
                <Input
                  id="pr-provider"
                  value={priceForm.provider}
                  invalid={Boolean(priceErrors.provider)}
                  onChange={(e) => {
                    setPriceForm((f) => ({ ...f, provider: e.target.value }))
                    if (priceErrors.provider) {
                      setPriceErrors((prev) => ({ ...prev, provider: undefined }))
                    }
                  }}
                />
              </FormField>
              <FormField label="模型名称" htmlFor="pr-model" required error={priceErrors.modelName}>
                <Input
                  id="pr-model"
                  value={priceForm.modelName}
                  invalid={Boolean(priceErrors.modelName)}
                  onChange={(e) => {
                    setPriceForm((f) => ({ ...f, modelName: e.target.value }))
                    if (priceErrors.modelName) {
                      setPriceErrors((prev) => ({ ...prev, modelName: undefined }))
                    }
                  }}
                  className="font-mono text-xs"
                />
              </FormField>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField
                label="输入单价 / 1k"
                htmlFor="pr-in"
                required
                error={priceErrors.inputPricePer1k}
              >
                <Input
                  id="pr-in"
                  type="number"
                  step="0.0001"
                  min="0"
                  invalid={Boolean(priceErrors.inputPricePer1k)}
                  value={priceForm.inputPricePer1k}
                  onChange={(e) => {
                    setPriceForm((f) => ({ ...f, inputPricePer1k: e.target.value }))
                    if (priceErrors.inputPricePer1k) {
                      setPriceErrors((prev) => ({ ...prev, inputPricePer1k: undefined }))
                    }
                  }}
                  className="font-mono tabular-nums"
                />
              </FormField>
              <FormField
                label="输出单价 / 1k"
                htmlFor="pr-out"
                required
                error={priceErrors.outputPricePer1k}
              >
                <Input
                  id="pr-out"
                  type="number"
                  step="0.0001"
                  min="0"
                  invalid={Boolean(priceErrors.outputPricePer1k)}
                  value={priceForm.outputPricePer1k}
                  onChange={(e) => {
                    setPriceForm((f) => ({ ...f, outputPricePer1k: e.target.value }))
                    if (priceErrors.outputPricePer1k) {
                      setPriceErrors((prev) => ({ ...prev, outputPricePer1k: undefined }))
                    }
                  }}
                  className="font-mono tabular-nums"
                />
              </FormField>
              <FormField label="币种" htmlFor="pr-cur">
                <Input
                  id="pr-cur"
                  value={priceForm.currency}
                  onChange={(e) => setPriceForm((f) => ({ ...f, currency: e.target.value }))}
                />
              </FormField>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPriceOpen(false)}>
              取消
            </Button>
            <Button loading={savePriceMutation.isPending} onClick={handleSavePrice}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
