import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { ArrowRight, GitCompare, Play, RefreshCw, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { listAgents } from '@/api/agent'
import {
  compareEvalExperiments,
  type EvalCompareResult,
  type EvalExperiment,
  getEvalDatasets,
  getEvalExperiments,
  runEvalExperiment,
} from '@/api/eval'
import { listKnowledgeBases } from '@/api/kb'
import { listPrompts } from '@/api/prompt'
import { listWorkflows } from '@/api/workflow'
import {
  Badge,
  type BadgeProps,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorState,
  FormField,
  InlineAlert,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  Select,
  type StatItem,
  StatStrip,
  StatusBadge,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { cn } from '@/lib/cn'
import { localizeStatus } from '@/locales/zh-CN'
import { formatTime, formatTokenCount, getErrorMessage } from '@/utils/format'

const TARGET_TYPE_META: Record<string, { label: string; variant: BadgeProps['variant'] }> = {
  prompt: { label: '提示词', variant: 'info' },
  rag: { label: 'RAG 知识库', variant: 'default' },
  agent: { label: 'Agent 代理', variant: 'warning' },
  workflow: { label: '工作流', variant: 'secondary' },
}

function formatSignedNumber(value: number, digits = 0, suffix = ''): string {
  const formatted = digits > 0 ? value.toFixed(digits) : value.toLocaleString()
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${formatted}${suffix}`
}

function pickSummaryNumber(
  summary: Record<string, unknown> | undefined,
  keys: string[],
): number | null {
  if (!summary) return null
  for (const key of keys) {
    const val = summary[key]
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val
    }
  }
  return null
}

function formatSummaryNumber(
  summary: Record<string, unknown> | undefined,
  keys: string[],
  digits = 0,
  nullText = '—',
): string {
  const val = pickSummaryNumber(summary, keys)
  if (val === null) return nullText
  return digits > 0 ? val.toFixed(digits) : val.toLocaleString()
}

function isExperimentActive(status?: string): boolean {
  const s = (status ?? '').trim().toUpperCase()
  return s === 'RUNNING' || s === 'PENDING' || s === 'PROCESSING'
}

export function EvalExperimentPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [filterDatasetId, setFilterDatasetId] = useState('')
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ datasetId: '', targetType: 'prompt', targetId: '' })
  const [formErrors, setFormErrors] = useState<{ datasetId?: string; targetId?: string }>({})

  const [compareOpen, setCompareOpen] = useState(false)
  const [expA, setExpA] = useState('')
  const [expB, setExpB] = useState('')
  const [compareResult, setCompareResult] = useState<EvalCompareResult | null>(null)

  const datasetsQuery = useQuery({
    queryKey: ['eval', 'datasets', 'all'],
    queryFn: () => getEvalDatasets({ page: 1, size: 100 }),
  })

  const parsedFilterDatasetId = filterDatasetId ? Number(filterDatasetId) : undefined

  const experimentsQuery = useQuery({
    queryKey: ['eval', 'experiments', parsedFilterDatasetId ?? 'all', page],
    queryFn: () => getEvalExperiments(parsedFilterDatasetId, { page, size: 10 }),
    refetchInterval: (query) => {
      const list = query.state.data?.records ?? []
      return list.some((item) => isExperimentActive(item.status)) ? 4000 : false
    },
  })

  const allExperimentsQuery = useQuery({
    queryKey: ['eval', 'experiments', 'compare-list'],
    queryFn: () => getEvalExperiments(undefined, { page: 1, size: 100 }),
    enabled: compareOpen,
  })

  const promptsQuery = useQuery({
    queryKey: ['prompts', 'eval-picker'],
    queryFn: () => listPrompts(),
    enabled: open && form.targetType === 'prompt',
  })

  const kbQuery = useQuery({
    queryKey: ['kb', 'eval-picker'],
    queryFn: listKnowledgeBases,
    enabled: open && form.targetType === 'rag',
  })

  const agentsQuery = useQuery({
    queryKey: ['agents', 'eval-picker'],
    queryFn: listAgents,
    enabled: open && form.targetType === 'agent',
  })

  const workflowsQuery = useQuery({
    queryKey: ['workflows', 'eval-picker'],
    queryFn: listWorkflows,
    enabled: open && form.targetType === 'workflow',
  })

  const targetOptions = useMemo(() => {
    if (form.targetType === 'prompt') {
      return (promptsQuery.data ?? [])
        .filter((p) => p.id !== undefined)
        .map((p) => ({ id: p.id!, name: p.title }))
    }
    if (form.targetType === 'rag') {
      return (kbQuery.data ?? []).map((kb) => ({ id: kb.id, name: kb.kbName }))
    }
    if (form.targetType === 'agent') {
      return (agentsQuery.data ?? [])
        .filter((a) => a.id !== undefined)
        .map((a) => ({ id: a.id!, name: a.name }))
    }
    return (workflowsQuery.data ?? [])
      .filter((w) => w.id !== undefined)
      .map((w) => ({ id: w.id!, name: w.name }))
  }, [form.targetType, promptsQuery.data, kbQuery.data, agentsQuery.data, workflowsQuery.data])

  const activeTargetQuery =
    form.targetType === 'prompt'
      ? promptsQuery
      : form.targetType === 'rag'
        ? kbQuery
        : form.targetType === 'agent'
          ? agentsQuery
          : workflowsQuery

  const targetLoading = activeTargetQuery.isLoading

  const datasetMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const d of datasetsQuery.data?.records ?? []) {
      map.set(d.id, d.name)
    }
    return map
  }, [datasetsQuery.data])

  const runMutation = useMutation({
    mutationFn: () =>
      runEvalExperiment({
        datasetId: Number(form.datasetId),
        targetType: form.targetType,
        targetId: Number(form.targetId),
      }),
    onSuccess: () => {
      setOpen(false)
      setFormErrors({})
      toast.success('评测实验已启动')
      void qc.invalidateQueries({ queryKey: ['eval', 'experiments'] })
    },
  })

  const compareMutation = useMutation({
    mutationFn: () => compareEvalExperiments(Number(expA), Number(expB)),
    onSuccess: (res) => setCompareResult(res),
  })

  const records = experimentsQuery.data?.records ?? []
  const filteredRecords = useMemo(() => {
    const q = debouncedKeyword.trim().toLowerCase()
    if (!q) return records
    return records.filter((item) => {
      const dsName = (datasetMap.get(item.datasetId) ?? '').toLowerCase()
      const typeLabel = (TARGET_TYPE_META[item.targetType]?.label ?? item.targetType).toLowerCase()
      return (
        String(item.id).includes(q) ||
        `#${item.id}`.includes(q) ||
        String(item.targetId).includes(q) ||
        dsName.includes(q) ||
        typeLabel.includes(q) ||
        item.targetType.toLowerCase().includes(q)
      )
    })
  }, [records, debouncedKeyword, datasetMap])
  const compareOptions = useMemo(
    () => (allExperimentsQuery.data?.records ?? records).filter((r) => r.status === 'SUCCESS'),
    [allExperimentsQuery.data?.records, records],
  )
  const selectedExpA = useMemo(
    () => compareOptions.find((r) => String(r.id) === expA),
    [compareOptions, expA],
  )
  const baselineCompareOptions = useMemo(() => {
    if (!selectedExpA) return compareOptions
    return compareOptions.filter(
      (r) => r.datasetId === selectedExpA.datasetId && r.id !== selectedExpA.id,
    )
  }, [compareOptions, selectedExpA])
  const hasRunning = records.some((item) => isExperimentActive(item.status))

  function openRunDialog() {
    runMutation.reset()
    setFormErrors({})
    setForm({
      datasetId: filterDatasetId || String(datasetsQuery.data?.records?.[0]?.id ?? ''),
      targetType: 'prompt',
      targetId: '',
    })
    setOpen(true)
  }

  function openCompareDialog() {
    compareMutation.reset()
    setCompareResult(null)
    const first = compareOptions[0]
    const second = first
      ? compareOptions.find((r) => r.datasetId === first.datasetId && r.id !== first.id)
      : undefined
    setExpA(String(first?.id ?? ''))
    setExpB(String(second?.id ?? ''))
    setCompareOpen(true)
  }

  function handleRunSubmit() {
    const errors: { datasetId?: string; targetId?: string } = {}
    if (!form.datasetId) errors.datasetId = '请选择评测数据集'
    const numericTargetId = Number(form.targetId)
    if (!form.targetId || !Number.isInteger(numericTargetId) || numericTargetId <= 0) {
      errors.targetId = '请选择有效的目标资源或输入正整数 ID'
    }
    if (errors.datasetId || errors.targetId) {
      setFormErrors(errors)
      return
    }
    setFormErrors({})
    runMutation.mutate()
  }

  const columns = useMemo<ColumnDef<EvalExperiment>[]>(
    () => [
      {
        accessorKey: 'id',
        header: '实验 ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-ink tabular-nums">
            #{row.original.id}
          </span>
        ),
      },
      {
        accessorKey: 'datasetId',
        header: '数据集',
        cell: ({ row }) => {
          const name = datasetMap.get(row.original.datasetId)
          return (
            <div className="min-w-0">
              <div className="truncate font-medium text-ink">
                {name ?? `数据集 #${row.original.datasetId}`}
              </div>
              <div className="font-mono text-[11px] text-ink-muted tabular-nums">
                #{row.original.datasetId}
              </div>
            </div>
          )
        },
      },
      {
        accessorKey: 'targetType',
        header: '目标类型',
        cell: ({ row }) => {
          const meta = TARGET_TYPE_META[row.original.targetType]
          return (
            <Badge variant={meta?.variant ?? 'outline'}>
              {meta?.label ?? row.original.targetType}
            </Badge>
          )
        },
      },
      {
        accessorKey: 'targetId',
        header: '目标 ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-secondary tabular-nums">
            #{row.original.targetId}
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
        header: '创建时间',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            {formatTime(row.original.createTime)}
          </span>
        ),
      },
      {
        id: 'report',
        header: '报告',
        enableSorting: false,
        cell: ({ row }) => (
          <Link
            to="/evaluation/experiment/$id"
            params={{ id: String(row.original.id) }}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary-text hover:underline"
          >
            查看报告
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        ),
      },
    ],
    [datasetMap],
  )

  return (
    <PageShell>
      <PageHeader
        title="评测实验"
        description="基于归属目标配置快照执行自动化评测，支持双实验得分、延迟与用量对比"
        divided
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              disabled={(experimentsQuery.data?.total ?? records.length) < 2}
              onClick={openCompareDialog}
            >
              <GitCompare className="h-4 w-4" aria-hidden="true" />
              对比实验
            </Button>
            <Button onClick={openRunDialog}>
              <Play className="h-4 w-4" aria-hidden="true" />
              发起实验
            </Button>
          </div>
        }
      />

      <PageToolbar
        left={
          <>
            <div className="w-56">
              <Select
                size="sm"
                aria-label="按数据集筛选实验"
                value={filterDatasetId}
                onChange={(e) => {
                  setFilterDatasetId(e.target.value)
                  setPage(1)
                }}
              >
                <option value="">全部数据集</option>
                {(datasetsQuery.data?.records ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    #{d.id} {d.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <Input
                size="sm"
                aria-label="筛选当前页实验"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="按实验 ID、数据集或类型筛选…"
                className="pl-8"
              />
            </div>
          </>
        }
        right={
          <>
            {debouncedKeyword.trim() ? (
              <Badge variant="secondary" className="tabular-nums">
                当前页筛选：{filteredRecords.length} / {records.length} 条
              </Badge>
            ) : null}
            {hasRunning ? (
              <Badge variant="info" dot>
                运行中实验自动刷新
              </Badge>
            ) : null}
            <Tooltip content="刷新实验列表">
              <span className="inline-flex">
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="刷新实验列表"
                  className="text-ink-muted hover:text-ink"
                  disabled={experimentsQuery.isFetching}
                  onClick={() => void experimentsQuery.refetch()}
                >
                  <RefreshCw
                    className={cn('h-3.5 w-3.5', experimentsQuery.isFetching && 'animate-spin')}
                    aria-hidden="true"
                  />
                </Button>
              </span>
            </Tooltip>
          </>
        }
      />

      {datasetsQuery.isError ? (
        <ErrorState
          compact
          title="数据集选项加载失败"
          message={getErrorMessage(datasetsQuery.error, '数据集选项加载失败')}
          onRetry={() => void datasetsQuery.refetch()}
        />
      ) : null}

      <DataTable
        columns={columns}
        data={filteredRecords}
        isLoading={experimentsQuery.isLoading}
        isError={experimentsQuery.isError}
        error={
          experimentsQuery.isError
            ? getErrorMessage(experimentsQuery.error, '评测实验列表加载失败')
            : null
        }
        onRetry={() => void experimentsQuery.refetch()}
        emptyTitle={debouncedKeyword.trim() ? '当前页无匹配实验' : '暂无评测实验'}
        emptyDescription={
          debouncedKeyword.trim()
            ? '请尝试清空筛选词或翻页查找'
            : '选择评测数据集与目标资源，立即发起一次配置快照评测'
        }
        emptyAction={
          debouncedKeyword.trim() ? (
            <Button variant="outline" size="sm" onClick={() => setKeyword('')}>
              清空筛选
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={openRunDialog}>
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              发起实验
            </Button>
          )
        }
        pagination={
          debouncedKeyword.trim()
            ? {
                page: 1,
                size: Math.max(filteredRecords.length, 10),
                total: filteredRecords.length,
                onPageChange: () => {},
              }
            : {
                page,
                size: 10,
                total: experimentsQuery.data?.total ?? 0,
                onPageChange: setPage,
              }
        }
      />

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (runMutation.isPending) return
          setOpen(next)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>发起评测实验</DialogTitle>
            <DialogDescription>
              后端将按当前账号归属权限构建目标快照并异步执行所有测试样本
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {runMutation.isError ? (
              <InlineAlert variant="danger">
                {getErrorMessage(runMutation.error, '启动实验失败')}
              </InlineAlert>
            ) : null}
            {datasetsQuery.isError ? (
              <ErrorState
                compact
                title="数据集列表加载失败"
                message={getErrorMessage(datasetsQuery.error, '无法加载可选评测数据集')}
                onRetry={() => void datasetsQuery.refetch()}
              />
            ) : null}
            {activeTargetQuery.isError ? (
              <ErrorState
                compact
                title="目标资源列表加载失败"
                message={getErrorMessage(activeTargetQuery.error, '无法加载归属资源列表')}
                onRetry={() => void activeTargetQuery.refetch()}
              />
            ) : null}
            <FormField
              label="评测数据集"
              htmlFor="eval-exp-dataset"
              required
              error={formErrors.datasetId}
            >
              <Select
                id="eval-exp-dataset"
                value={form.datasetId}
                invalid={Boolean(formErrors.datasetId)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, datasetId: e.target.value }))
                  if (formErrors.datasetId && e.target.value) {
                    setFormErrors((prev) => ({ ...prev, datasetId: undefined }))
                  }
                }}
              >
                <option value="">请选择评测数据集</option>
                {(datasetsQuery.data?.records ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    #{d.id} {d.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="目标类型" htmlFor="eval-exp-target-type" required>
              <Select
                id="eval-exp-target-type"
                value={form.targetType}
                onChange={(e) =>
                  setForm((f) => ({ ...f, targetType: e.target.value, targetId: '' }))
                }
              >
                <option value="prompt">提示词</option>
                <option value="rag">RAG 知识库</option>
                <option value="agent">Agent 代理</option>
                <option value="workflow">工作流</option>
              </Select>
            </FormField>
            <FormField
              label="选择已有目标资源"
              htmlFor="eval-exp-target-picker"
              hint={
                targetLoading
                  ? '正在加载归属资源列表…'
                  : targetOptions.length > 0
                    ? '选择后将自动填充下方目标资源 ID'
                    : '当前类型暂无可选资源，您也可以直接在下方输入目标 ID'
              }
            >
              <Select
                id="eval-exp-target-picker"
                disabled={targetLoading}
                value={
                  targetOptions.some((o) => String(o.id) === form.targetId) ? form.targetId : ''
                }
                onChange={(e) => {
                  setForm((f) => ({ ...f, targetId: e.target.value }))
                  if (formErrors.targetId && e.target.value) {
                    setFormErrors((prev) => ({ ...prev, targetId: undefined }))
                  }
                }}
              >
                <option value="">{targetLoading ? '加载中…' : '从我的资源中选择（可选）'}</option>
                {targetOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    #{item.id} {item.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField
              label="目标资源 ID"
              htmlFor="eval-exp-target-id"
              required
              error={formErrors.targetId}
            >
              <Input
                id="eval-exp-target-id"
                type="number"
                min={1}
                invalid={Boolean(formErrors.targetId)}
                placeholder="输入目标资源正整数 ID"
                value={form.targetId}
                onChange={(e) => {
                  setForm((f) => ({ ...f, targetId: e.target.value }))
                  if (formErrors.targetId && e.target.value) {
                    setFormErrors((prev) => ({ ...prev, targetId: undefined }))
                  }
                }}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={runMutation.isPending}
              onClick={() => setOpen(false)}
            >
              取消
            </Button>
            <Button size="sm" loading={runMutation.isPending} onClick={handleRunSubmit}>
              启动实验
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={compareOpen}
        onOpenChange={(next) => {
          if (compareMutation.isPending) return
          setCompareOpen(next)
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>双实验指标对比</DialogTitle>
            <DialogDescription>
              对比两组实验的平均得分、平均延迟与 Token 消耗差值；缺失用量严格标记为「未采集」
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {allExperimentsQuery.isError ? (
              <ErrorState
                compact
                title="可选实验列表加载失败"
                message={getErrorMessage(allExperimentsQuery.error, '无法加载完整对比实验列表')}
                onRetry={() => void allExperimentsQuery.refetch()}
              />
            ) : null}
            {compareMutation.isError ? (
              <InlineAlert variant="danger">
                {getErrorMessage(compareMutation.error, '实验对比失败')}
              </InlineAlert>
            ) : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="实验 A（待评估）" htmlFor="cmp-a" required>
                <Select
                  id="cmp-a"
                  value={expA}
                  onChange={(e) => {
                    const nextA = e.target.value
                    setExpA(nextA)
                    const chosenA = compareOptions.find((r) => String(r.id) === nextA)
                    const chosenB = compareOptions.find((r) => String(r.id) === expB)
                    if (
                      chosenA &&
                      chosenB &&
                      (chosenB.datasetId !== chosenA.datasetId || chosenB.id === chosenA.id)
                    ) {
                      const replacement = compareOptions.find(
                        (r) => r.datasetId === chosenA.datasetId && r.id !== chosenA.id,
                      )
                      setExpB(String(replacement?.id ?? ''))
                    }
                    setCompareResult(null)
                  }}
                >
                  <option value="">请选择实验</option>
                  {compareOptions.map((r) => (
                    <option key={r.id} value={r.id}>
                      实验 #{r.id} · {TARGET_TYPE_META[r.targetType]?.label ?? r.targetType}（
                      {localizeStatus(r.status)}）
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="基线实验 B" htmlFor="cmp-b" required>
                <Select
                  id="cmp-b"
                  value={expB}
                  onChange={(e) => {
                    setExpB(e.target.value)
                    setCompareResult(null)
                  }}
                >
                  <option value="">请选择实验</option>
                  {baselineCompareOptions.map((r) => (
                    <option key={r.id} value={r.id}>
                      实验 #{r.id} · {TARGET_TYPE_META[r.targetType]?.label ?? r.targetType}（
                      {localizeStatus(r.status)}）
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>

            {compareOptions.length < 2 ? (
              <InlineAlert variant="info">
                至少需要两个同一数据集下已成功的实验才可进行对比
              </InlineAlert>
            ) : null}

            {expA && expB && expA === expB ? (
              <InlineAlert variant="warning">请选择两个不同的实验进行对比</InlineAlert>
            ) : null}

            {compareResult ? (
              <div className="space-y-4 border-t border-line pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">综合对比结论</span>
                  {compareResult.comparisonOutcome === 'TIE' ? (
                    <Badge variant="outline" dot>
                      平分（得分一致）
                    </Badge>
                  ) : compareResult.comparisonOutcome === 'INCONCLUSIVE' ||
                    compareResult.betterExperimentId == null ? (
                    <Badge variant="warning" dot>
                      指标缺失，无法判定
                    </Badge>
                  ) : (
                    <Badge variant="success" dot>
                      更优实验：#{compareResult.betterExperimentId}
                    </Badge>
                  )}
                </div>

                <StatStrip
                  columns={3}
                  items={
                    [
                      {
                        key: 'scoreDelta',
                        label: '得分差值（A - B）',
                        value:
                          compareResult.scoreDelta == null
                            ? '未采集'
                            : formatSignedNumber(compareResult.scoreDelta, 4),
                        tone:
                          compareResult.scoreDelta == null
                            ? 'default'
                            : compareResult.scoreDelta > 0
                              ? 'success'
                              : compareResult.scoreDelta < 0
                                ? 'danger'
                                : 'default',
                      },
                      {
                        key: 'latencyDelta',
                        label: '延迟差值（A - B）',
                        value:
                          compareResult.latencyDeltaMs == null
                            ? '未采集'
                            : formatSignedNumber(compareResult.latencyDeltaMs, 0, ' ms'),
                        tone:
                          compareResult.latencyDeltaMs == null
                            ? 'default'
                            : compareResult.latencyDeltaMs < 0
                              ? 'success'
                              : compareResult.latencyDeltaMs > 0
                                ? 'warning'
                                : 'default',
                      },
                      {
                        key: 'tokenDelta',
                        label: 'Token 差值（A - B）',
                        value:
                          compareResult.tokenDelta === null ||
                          compareResult.tokenDelta === undefined
                            ? '未采集'
                            : formatSignedNumber(compareResult.tokenDelta, 0),
                      },
                    ] satisfies StatItem[]
                  }
                />

                <div className="divide-y divide-line border-t border-b border-line text-xs">
                  <div className="grid grid-cols-3 gap-2 py-2 font-medium text-ink-muted">
                    <span>汇总指标</span>
                    <span className="tabular-nums">实验 A（#{compareResult.experimentId}）</span>
                    <span className="tabular-nums">
                      基线 B（#{compareResult.baselineExperimentId}）
                    </span>
                  </div>
                  {(
                    [
                      {
                        label: '平均得分',
                        a: formatSummaryNumber(
                          compareResult.experimentSummary,
                          ['average_score', 'avgScore'],
                          4,
                        ),
                        b: formatSummaryNumber(
                          compareResult.baselineSummary,
                          ['average_score', 'avgScore'],
                          4,
                        ),
                      },
                      {
                        label: '平均延迟 (ms)',
                        a: formatSummaryNumber(
                          compareResult.experimentSummary,
                          ['average_latency_ms', 'avgLatencyMs'],
                          1,
                        ),
                        b: formatSummaryNumber(
                          compareResult.baselineSummary,
                          ['average_latency_ms', 'avgLatencyMs'],
                          1,
                        ),
                      },
                      {
                        label: '目标模型 Token',
                        a: formatTokenCount(
                          pickSummaryNumber(compareResult.experimentSummary, [
                            'total_tokens',
                            'totalTokens',
                            'targetTokens',
                          ]),
                        ),
                        b: formatTokenCount(
                          pickSummaryNumber(compareResult.baselineSummary, [
                            'total_tokens',
                            'totalTokens',
                            'targetTokens',
                          ]),
                        ),
                      },
                      {
                        label: '评审模型 Token',
                        a: formatTokenCount(
                          pickSummaryNumber(compareResult.experimentSummary, [
                            'judge_total_tokens',
                            'judgeTokens',
                          ]),
                        ),
                        b: formatTokenCount(
                          pickSummaryNumber(compareResult.baselineSummary, [
                            'judge_total_tokens',
                            'judgeTokens',
                          ]),
                        ),
                      },
                    ] as const
                  ).map((row) => (
                    <div key={row.label} className="grid grid-cols-3 gap-2 py-2">
                      <span className="text-ink-secondary">{row.label}</span>
                      <span className="font-mono text-ink tabular-nums">{row.a}</span>
                      <span className="font-mono text-ink tabular-nums">{row.b}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={compareMutation.isPending}
              onClick={() => setCompareOpen(false)}
            >
              关闭
            </Button>
            <Button
              size="sm"
              disabled={!expA || !expB || expA === expB}
              loading={compareMutation.isPending}
              onClick={() => compareMutation.mutate()}
            >
              执行对比
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
