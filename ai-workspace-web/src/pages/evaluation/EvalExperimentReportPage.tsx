import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { ArrowLeft, Eye, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { type EvalCase, type EvalResult, getEvalCases, getEvalExperimentReport } from '@/api/eval'
import {
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorState,
  InlineAlert,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  SegmentedControl,
  type StatItem,
  StatStrip,
  StatusBadge,
  Tooltip,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { cn } from '@/lib/cn'
import { localizeStatus } from '@/locales/zh-CN'
import { formatTokenCount, getErrorMessage } from '@/utils/format'

type ResultStatusFilter = 'all' | 'passed' | 'failed'

interface ParsedTokenUsage {
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
}

function safeJsonRecord(raw?: string | null): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function formatPrettyContent(raw?: string | null): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const parsed = JSON.parse(trimmed)
    if (typeof parsed === 'string') return parsed
    if (parsed === null) return ''
    return JSON.stringify(parsed, null, 2)
  } catch {
    return raw
  }
}

function pickNumberOrNull(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'number' && Number.isFinite(val)) return val
  }
  return null
}

function extractUsageBlock(raw: unknown): ParsedTokenUsage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { promptTokens: null, completionTokens: null, totalTokens: null }
  }
  const obj = raw as Record<string, unknown>
  return {
    promptTokens: pickNumberOrNull(obj, ['prompt_tokens', 'promptTokens', 'input_tokens']),
    completionTokens: pickNumberOrNull(obj, [
      'completion_tokens',
      'completionTokens',
      'output_tokens',
    ]),
    totalTokens: pickNumberOrNull(obj, ['total_tokens', 'totalTokens', 'targetTokens']),
  }
}

function extractResultUsage(result: EvalResult): {
  target: ParsedTokenUsage
  judge: ParsedTokenUsage
} {
  const tokenObj = safeJsonRecord(result.tokenUsage)
  const metricsObj = safeJsonRecord(result.metrics)

  const target = extractUsageBlock(tokenObj)
  const judgeBlockFromMetrics = metricsObj.judge_token_usage ?? metricsObj.judgeTokenUsage
  let judge = extractUsageBlock(judgeBlockFromMetrics)

  if (judge.totalTokens === null) {
    const fallbackTotal = pickNumberOrNull(tokenObj, ['judge_total_tokens', 'judgeTokens'])
    if (fallbackTotal !== null) {
      judge = {
        ...judge,
        totalTokens: fallbackTotal,
      }
    }
  }
  return { target, judge }
}

function getScoreToneClass(score: number): string {
  if (score >= 0.8) return 'bg-success'
  if (score >= 0.5) return 'bg-warning'
  return 'bg-danger'
}

function statusToStatTone(status?: string): StatItem['tone'] {
  const s = (status ?? '').trim().toUpperCase()
  if (s === 'COMPLETED' || s === 'SUCCESS' || s === 'SUCCEEDED' || s === 'DONE') return 'success'
  if (s === 'FAILED' || s === 'ERROR') return 'danger'
  if (s === 'RUNNING' || s === 'PROCESSING') return 'info'
  return 'warning'
}

export function EvalExperimentReportPage() {
  const { id } = useParams({ strict: false }) as { id?: string }
  const expId = Number(id)
  const validExpId = Number.isFinite(expId) && expId > 0
  const [selectedResult, setSelectedResult] = useState<EvalResult | null>(null)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [statusFilter, setStatusFilter] = useState<ResultStatusFilter>('all')

  const reportQuery = useQuery({
    queryKey: ['eval', 'report', expId],
    queryFn: () => getEvalExperimentReport(expId),
    enabled: validExpId,
  })

  const exp = reportQuery.data?.experiment
  const results = reportQuery.data?.results ?? []

  const passedCount = useMemo(() => results.filter((r) => !r.errorMsg).length, [results])
  const failedCount = results.length - passedCount

  const statusFilterOptions = useMemo(
    () =>
      [
        { value: 'all', label: '全部', count: results.length },
        { value: 'passed', label: '通过', count: passedCount },
        { value: 'failed', label: '失败', count: failedCount },
      ] as const,
    [results.length, passedCount, failedCount],
  )

  const filteredResults = useMemo(() => {
    const q = debouncedKeyword.trim().toLowerCase()
    return results.filter((r) => {
      if (statusFilter === 'passed' && r.errorMsg) return false
      if (statusFilter === 'failed' && !r.errorMsg) return false
      if (!q) return true
      return (
        String(r.caseId).includes(q) ||
        `#${r.caseId}`.includes(q) ||
        (r.output ?? '').toLowerCase().includes(q) ||
        (r.errorMsg ?? '').toLowerCase().includes(q)
      )
    })
  }, [results, statusFilter, debouncedKeyword])

  const casesQuery = useQuery({
    queryKey: ['eval', 'report-cases', exp?.datasetId],
    queryFn: async () => {
      const datasetId = exp!.datasetId
      const collected: EvalCase[] = []
      let total = 0
      const pageSize = 100
      const maxPages = 20
      for (let page = 1; page <= maxPages; page += 1) {
        const res = await getEvalCases(datasetId, { page, size: pageSize })
        total = res.total
        const batch = res.records ?? []
        collected.push(...batch)
        if (collected.length >= total || batch.length < pageSize) break
      }
      return { records: collected, total }
    },
    enabled: Boolean(exp?.datasetId),
  })

  const caseMap = useMemo(() => {
    const map = new Map<number, EvalCase>()
    for (const c of casesQuery.data?.records ?? []) {
      map.set(c.id, c)
    }
    return map
  }, [casesQuery.data])

  const summary = safeJsonRecord(exp?.summary)
  const avgScore = pickNumberOrNull(summary, ['average_score', 'avgScore'])
  const avgLatency = pickNumberOrNull(summary, ['average_latency_ms', 'avgLatencyMs'])
  const totalCases = pickNumberOrNull(summary, ['total_cases', 'totalCases'])
  const successfulCases = pickNumberOrNull(summary, ['successful_cases', 'successfulCases'])
  const targetTokens = pickNumberOrNull(summary, ['total_tokens', 'totalTokens', 'targetTokens'])
  const judgeTokens = pickNumberOrNull(summary, ['judge_total_tokens', 'judgeTokens'])
  const usageIncomplete =
    summary.usage_complete === false ||
    (exp &&
      (exp.status === 'COMPLETED' || exp.status === 'SUCCESS') &&
      (targetTokens === null || judgeTokens === null))

  const stats: StatItem[] = [
    {
      key: 'status',
      label: '实验状态',
      value: exp?.status ? localizeStatus(exp.status) : '—',
      hint:
        totalCases !== null && successfulCases !== null
          ? `通过 ${successfulCases.toLocaleString()} / ${totalCases.toLocaleString()} 条样本`
          : undefined,
      tone: statusToStatTone(exp?.status),
    },
    {
      key: 'avgScore',
      label: '平均得分',
      value: avgScore !== null ? avgScore.toFixed(3) : '—',
      hint: avgLatency !== null ? `平均延迟 ${avgLatency.toFixed(0)} ms` : undefined,
      tone:
        avgScore === null
          ? 'default'
          : avgScore >= 0.8
            ? 'success'
            : avgScore >= 0.5
              ? 'warning'
              : 'danger',
    },
    {
      key: 'targetTokens',
      label: '目标模型 Token',
      value: formatTokenCount(targetTokens),
      hint: targetTokens === null ? '供应商未返回完整用量' : '目标执行累计 Token',
    },
    {
      key: 'judgeTokens',
      label: '评审模型 Token',
      value: formatTokenCount(judgeTokens),
      hint: judgeTokens === null ? '无评审用量或未采集' : '自动评审累计 Token',
    },
  ]

  const columns = useMemo<ColumnDef<EvalResult>[]>(
    () => [
      {
        accessorKey: 'caseId',
        header: '样本 ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-ink tabular-nums">
            #{row.original.caseId}
          </span>
        ),
      },
      {
        id: 'rowStatus',
        header: '结果',
        enableSorting: false,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.errorMsg ? 'FAILED' : 'SUCCESS'}
            label={row.original.errorMsg ? '失败' : '通过'}
          />
        ),
      },
      {
        accessorKey: 'score',
        header: '得分',
        cell: ({ row }) => {
          const rawScore = row.original.score
          const hasScore = typeof rawScore === 'number' && Number.isFinite(rawScore)
          const clamped = hasScore ? Math.max(0, Math.min(1, rawScore)) : 0
          return (
            <div className="flex items-center gap-2.5">
              <div
                className="h-1.5 w-16 overflow-hidden rounded-[var(--radius-xs)] bg-surface-subtle"
                aria-hidden="true"
              >
                <div
                  className={cn(
                    'h-full rounded-[var(--radius-xs)] transition-[width] duration-[var(--duration-standard)]',
                    getScoreToneClass(clamped),
                  )}
                  style={{ width: `${Math.round(clamped * 100)}%` }}
                />
              </div>
              <span className="font-mono text-xs font-medium text-ink tabular-nums">
                {hasScore ? rawScore.toFixed(3) : '—'}
              </span>
            </div>
          )
        },
      },
      {
        accessorKey: 'latencyMs',
        header: '延迟 (ms)',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-secondary tabular-nums">
            {typeof row.original.latencyMs === 'number'
              ? `${row.original.latencyMs.toLocaleString()} ms`
              : '—'}
          </span>
        ),
      },
      {
        accessorKey: 'tokenUsage',
        header: '用量（目标 / 评审）',
        cell: ({ row }) => {
          const { target, judge } = extractResultUsage(row.original)
          return (
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {formatTokenCount(target.totalTokens)} / {formatTokenCount(judge.totalTokens)}
            </span>
          )
        },
      },
      {
        accessorKey: 'output',
        header: '输出 / 错误',
        cell: ({ row }) => {
          if (row.original.errorMsg) {
            return <span className="line-clamp-2 text-xs text-danger">{row.original.errorMsg}</span>
          }
          const preview = formatPrettyContent(row.original.output)
          return (
            <span className="line-clamp-2 max-w-md text-xs text-ink-muted">{preview || '—'}</span>
          )
        },
      },
      {
        id: 'inspect',
        header: '详情',
        enableSorting: false,
        cell: ({ row }) => (
          <Tooltip content="查看样本详情">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`查看样本 #${row.original.caseId} 详情`}
              className="text-ink-muted hover:bg-surface-hover hover:text-primary-text focus-visible:text-primary-text"
              onClick={(e) => {
                e.stopPropagation()
                setSelectedResult(row.original)
              }}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </Tooltip>
        ),
      },
    ],
    [],
  )

  const inspectedCase = selectedResult ? caseMap.get(selectedResult.caseId) : undefined
  const inspectedUsage = selectedResult ? extractResultUsage(selectedResult) : null
  const inspectedMetrics = useMemo(() => {
    if (!selectedResult) return []
    const parsed = safeJsonRecord(selectedResult.metrics)
    return Object.entries(parsed).filter(
      ([k]) => k !== 'judge_token_usage' && k !== 'judgeTokenUsage',
    )
  }, [selectedResult])

  return (
    <PageShell>
      <PageHeader
        title={`评测报告 #${id ?? '—'}`}
        description="目标模型用量与评审模型用量独立展示，缺失用量严格标记为「未采集」；点击样本行可查看完整输入输出与指标"
        divided
        actions={
          <div className="flex items-center gap-2">
            {exp?.status ? <StatusBadge status={exp.status} /> : null}
            <Button variant="outline" size="sm" asChild>
              <Link to="/evaluation/experiment">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                返回实验列表
              </Link>
            </Button>
          </div>
        }
      />

      {!validExpId ? (
        <ErrorState title="无效的实验编号" message="请从评测实验列表进入有效的实验报告页面" />
      ) : reportQuery.isError ? (
        <ErrorState
          title="评测报告加载失败"
          message={getErrorMessage(reportQuery.error, '评测报告加载失败')}
          onRetry={() => void reportQuery.refetch()}
        />
      ) : (
        <>
          <StatStrip items={stats} loading={reportQuery.isLoading} columns={4} />

          {usageIncomplete ? (
            <InlineAlert variant="info" title="用量采集说明">
              部分或全部样本未从模型供应商获取到完整 Token
              用量，系统严格展示为「未采集」，不会将缺失值折算为零。
            </InlineAlert>
          ) : null}

          <PageToolbar
            left={
              <>
                <SegmentedControl
                  ariaLabel="按样本结果筛选"
                  size="sm"
                  options={statusFilterOptions}
                  value={statusFilter}
                  onValueChange={setStatusFilter}
                />
                <div className="relative w-full sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                    aria-hidden="true"
                  />
                  <Input
                    size="sm"
                    aria-label="筛选样本评测结果"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="按样本 ID、输出或错误筛选…"
                    className="pl-8"
                  />
                </div>
              </>
            }
            right={
              <span className="text-xs text-ink-muted tabular-nums">
                {statusFilter !== 'all' || debouncedKeyword.trim()
                  ? `显示 ${filteredResults.length.toLocaleString()} / 共 ${results.length.toLocaleString()} 条样本`
                  : `共 ${results.length.toLocaleString()} 条样本`}
              </span>
            }
          />

          <DataTable
            columns={columns}
            data={filteredResults}
            getRowId={(r) => String(r.id)}
            selectedRowId={selectedResult?.id ?? null}
            className="[&_tr[data-selected=true]]:bg-accent [&_tr[data-selected=true]>td:first-child]:shadow-[inset_2px_0_0_var(--c-primary)]"
            onRowClick={(r) => setSelectedResult(r)}
            isLoading={reportQuery.isLoading}
            emptyTitle={
              statusFilter !== 'all' || debouncedKeyword.trim()
                ? '未找到匹配的样本评测结果'
                : '暂无样本评测结果'
            }
            emptyDescription={
              statusFilter !== 'all' || debouncedKeyword.trim()
                ? '请尝试切换结果筛选或清空搜索关键词'
                : '实验仍在执行或未产出样本记录，请稍后刷新查看'
            }
            emptyAction={
              statusFilter !== 'all' || debouncedKeyword.trim() ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setStatusFilter('all')
                    setKeyword('')
                  }}
                >
                  重置筛选
                </Button>
              ) : undefined
            }
          />
        </>
      )}

      <Dialog
        open={Boolean(selectedResult)}
        onOpenChange={(open) => {
          if (!open) setSelectedResult(null)
        }}
      >
        <DialogContent size="lg">
          {selectedResult ? (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="tabular-nums">
                    样本 #{selectedResult.caseId} 评测详情
                  </DialogTitle>
                  <StatusBadge
                    status={selectedResult.errorMsg ? 'FAILED' : 'SUCCESS'}
                    label={selectedResult.errorMsg ? '失败' : '通过'}
                  />
                </div>
                <DialogDescription className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                  <span>
                    得分：
                    {typeof selectedResult.score === 'number'
                      ? selectedResult.score.toFixed(3)
                      : '—'}
                  </span>
                  <span>
                    延迟：
                    {typeof selectedResult.latencyMs === 'number'
                      ? `${selectedResult.latencyMs.toLocaleString()} ms`
                      : '—'}
                  </span>
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                {selectedResult.errorMsg ? (
                  <InlineAlert variant="danger" title="执行错误">
                    {selectedResult.errorMsg}
                  </InlineAlert>
                ) : null}

                {inspectedUsage ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-[var(--radius-control)] border border-line bg-surface-subtle p-3">
                      <div className="text-xs font-medium text-ink">目标模型用量</div>
                      <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <dt className="text-[11px] text-ink-muted">输入</dt>
                          <dd className="mt-0.5 font-mono font-medium text-ink tabular-nums">
                            {formatTokenCount(inspectedUsage.target.promptTokens)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-ink-muted">输出</dt>
                          <dd className="mt-0.5 font-mono font-medium text-ink tabular-nums">
                            {formatTokenCount(inspectedUsage.target.completionTokens)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-ink-muted">合计</dt>
                          <dd className="mt-0.5 font-mono font-semibold text-ink tabular-nums">
                            {formatTokenCount(inspectedUsage.target.totalTokens)}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="rounded-[var(--radius-control)] border border-line bg-surface-subtle p-3">
                      <div className="text-xs font-medium text-ink">评审模型用量</div>
                      <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <dt className="text-[11px] text-ink-muted">输入</dt>
                          <dd className="mt-0.5 font-mono font-medium text-ink tabular-nums">
                            {formatTokenCount(inspectedUsage.judge.promptTokens)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-ink-muted">输出</dt>
                          <dd className="mt-0.5 font-mono font-medium text-ink tabular-nums">
                            {formatTokenCount(inspectedUsage.judge.completionTokens)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-ink-muted">合计</dt>
                          <dd className="mt-0.5 font-mono font-semibold text-ink tabular-nums">
                            {formatTokenCount(inspectedUsage.judge.totalTokens)}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                ) : null}

                {casesQuery.isError ? (
                  <ErrorState
                    compact
                    title="原始样本内容加载失败"
                    message={getErrorMessage(casesQuery.error, '无法加载样本输入与参考答案')}
                    onRetry={() => void casesQuery.refetch()}
                  />
                ) : null}

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-ink-secondary">样本输入</div>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] bg-surface-subtle p-3 font-mono text-xs leading-5 text-ink">
                    {inspectedCase?.input || '未关联到原始样本输入'}
                  </pre>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-ink-secondary">模型实际输出</div>
                  <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] bg-surface-subtle p-3 font-mono text-xs leading-5 text-ink">
                    {formatPrettyContent(selectedResult.output) || '无输出内容'}
                  </pre>
                </div>

                {inspectedCase?.expectedOutput || inspectedCase?.referenceAnswer ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-ink-secondary">期望输出</div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] bg-surface-subtle p-3 font-mono text-xs leading-5 text-ink-secondary">
                        {inspectedCase.expectedOutput || '未配置'}
                      </pre>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-ink-secondary">参考答案</div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] bg-surface-subtle p-3 font-mono text-xs leading-5 text-ink-secondary">
                        {inspectedCase.referenceAnswer || '未配置'}
                      </pre>
                    </div>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-ink-secondary">解析后的评测指标</div>
                  {inspectedMetrics.length > 0 ? (
                    <div className="divide-y divide-line rounded-[var(--radius-control)] border border-line bg-surface">
                      {inspectedMetrics.map(([key, value]) => (
                        <div
                          key={key}
                          className="flex items-start justify-between gap-4 px-3 py-2 text-xs"
                        >
                          <span className="font-mono text-ink-muted">{key}</span>
                          <span className="max-w-[70%] break-words text-right font-mono text-ink tabular-nums">
                            {value === null || value === undefined
                              ? '未采集'
                              : typeof value === 'object'
                                ? JSON.stringify(value)
                                : String(value)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-ink-muted">暂无额外指标明细</p>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setSelectedResult(null)}>
                  关闭
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
