import {
  type EvalExperiment,
  getEvalDatasets,
  getEvalExperiments,
  runEvalExperiment,
} from '@/api/eval'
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
  Select,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { ArrowRight, Play } from 'lucide-react'
import { useState } from 'react'

export function EvalExperimentPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ datasetId: '', targetType: 'prompt', targetId: '' })

  const datasetsQuery = useQuery({
    queryKey: ['eval', 'datasets', 'all'],
    queryFn: () => getEvalDatasets({ page: 1, size: 100 }),
  })
  const experimentsQuery = useQuery({
    queryKey: ['eval', 'experiments', page],
    queryFn: () => getEvalExperiments(undefined, { page, size: 10 }),
  })

  const runMutation = useMutation({
    mutationFn: () =>
      runEvalExperiment({
        datasetId: Number(form.datasetId),
        targetType: form.targetType,
        targetId: Number(form.targetId),
      }),
    onSuccess: () => {
      setOpen(false)
      toast.success('评测实验已启动')
      void qc.invalidateQueries({ queryKey: ['eval', 'experiments'] })
    },
  })

  const columns: ColumnDef<EvalExperiment>[] = [
    { accessorKey: 'id', header: '实验 ID' },
    { accessorKey: 'datasetId', header: '数据集 ID' },
    {
      accessorKey: 'targetType',
      header: '目标类型',
      cell: ({ row }) => <Badge variant="outline">{row.original.targetType}</Badge>,
    },
    { accessorKey: 'targetId', header: '目标 ID' },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.status === 'COMPLETED' || row.original.status === 'SUCCESS'
              ? 'success'
              : row.original.status === 'FAILED'
                ? 'danger'
                : 'warning'
          }
        >
          {row.original.status}
        </Badge>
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
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          查看报告 <ArrowRight className="h-3 w-3" />
        </Link>
      ),
    },
  ]

  return (
    <PageShell>
      <PageHeader
        title="评测实验"
        description="基于归属目标配置快照运行评测实验，失败工作流不计为成功"
        actions={
          <Button onClick={() => setOpen(true)}>
            <Play className="h-4 w-4" />
            发起实验
          </Button>
        }
      />

      <DataTable
        columns={columns}
        data={experimentsQuery.data?.records ?? []}
        isLoading={experimentsQuery.isLoading}
        pagination={{
          page,
          size: 10,
          total: experimentsQuery.data?.total ?? 0,
          onPageChange: setPage,
        }}
      />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>发起评测实验</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Select
              value={form.datasetId}
              onChange={(e) => setForm((f) => ({ ...f, datasetId: e.target.value }))}
            >
              <option value="">选择数据集</option>
              {(datasetsQuery.data?.records ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  #{d.id} {d.name}
                </option>
              ))}
            </Select>
            <Select
              value={form.targetType}
              onChange={(e) => setForm((f) => ({ ...f, targetType: e.target.value }))}
            >
              <option value="prompt">prompt</option>
              <option value="rag">rag</option>
              <option value="agent">agent</option>
              <option value="workflow">workflow</option>
            </Select>
            <Input
              type="number"
              placeholder="目标资源 ID"
              value={form.targetId}
              onChange={(e) => setForm((f) => ({ ...f, targetId: e.target.value }))}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button
              disabled={!form.datasetId || !form.targetId || runMutation.isPending}
              onClick={() => runMutation.mutate()}
            >
              启动实验
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
