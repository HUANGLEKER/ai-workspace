import { type EvalResult, getEvalExperimentReport } from '@/api/eval'
import { Badge, Button, DataTable, PageHeader, PageShell, StatStrip } from '@/components/ui'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { ArrowLeft } from 'lucide-react'

function safeJson(raw?: string): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function formatNullableUsage(v: unknown): string {
  if (v === null || v === undefined) return '未采集'
  return typeof v === 'number' ? v.toLocaleString() : String(v)
}

export function EvalExperimentReportPage() {
  const { id } = useParams({ strict: false }) as { id?: string }
  const expId = Number(id)

  const reportQuery = useQuery({
    queryKey: ['eval', 'report', expId],
    queryFn: () => getEvalExperimentReport(expId),
    enabled: Number.isFinite(expId) && expId > 0,
  })

  const exp = reportQuery.data?.experiment
  const summary = safeJson(exp?.summary)

  const stats = [
    { key: 'status', label: '实验状态', value: exp?.status ?? '—' },
    {
      key: 'avgScore',
      label: '平均得分',
      value: typeof summary.avgScore === 'number' ? summary.avgScore.toFixed(3) : '—',
    },
    {
      key: 'targetTokens',
      label: '目标模型 Token',
      value: formatNullableUsage(summary.totalTokens ?? summary.targetTokens),
    },
    {
      key: 'judgeTokens',
      label: 'Judge Token',
      value: formatNullableUsage(summary.judgeTokens),
    },
  ]

  const columns: ColumnDef<EvalResult>[] = [
    { accessorKey: 'caseId', header: '样本 ID' },
    {
      accessorKey: 'score',
      header: '得分',
      cell: ({ row }) => <Badge variant="default">{row.original.score.toFixed(3)}</Badge>,
    },
    { accessorKey: 'latencyMs', header: '延迟(ms)' },
    {
      accessorKey: 'tokenUsage',
      header: '用量（目标 / Judge）',
      cell: ({ row }) => {
        const u = safeJson(row.original.tokenUsage)
        return (
          <span className="text-xs text-ink-muted">
            {formatNullableUsage(u.totalTokens ?? u.targetTokens)} /{' '}
            {formatNullableUsage(u.judgeTokens)}
          </span>
        )
      },
    },
    {
      accessorKey: 'output',
      header: '输出 / 错误',
      cell: ({ row }) =>
        row.original.errorMsg ? (
          <span className="text-xs text-danger">{row.original.errorMsg}</span>
        ) : (
          <span className="line-clamp-2 text-xs text-ink-muted">{row.original.output || '—'}</span>
        ),
    },
  ]

  return (
    <PageShell>
      <PageHeader
        title={`评测报告 #${id ?? '—'}`}
        description="目标模型用量与 Judge 用量独立展示，未知用量显示为「未采集」"
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/evaluation/experiment">
              <ArrowLeft className="h-3.5 w-3.5" />
              返回实验列表
            </Link>
          </Button>
        }
      />

      <StatStrip items={stats} />

      <DataTable
        columns={columns}
        data={reportQuery.data?.results ?? []}
        isLoading={reportQuery.isLoading}
      />
    </PageShell>
  )
}
