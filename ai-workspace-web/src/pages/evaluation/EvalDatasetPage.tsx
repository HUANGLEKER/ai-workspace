import {
  type EvalCase,
  type EvalDataset,
  addEvalCase,
  addEvalDataset,
  getEvalCases,
  getEvalDatasets,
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
  Textarea,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus } from 'lucide-react'
import { useState } from 'react'

export function EvalDatasetPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [selectedDatasetId, setSelectedDatasetId] = useState<number | undefined>()
  const [dsOpen, setDsOpen] = useState(false)
  const [caseOpen, setCaseOpen] = useState(false)
  const [dsForm, setDsForm] = useState({ name: '', datasetType: 'qa', description: '' })
  const [caseForm, setCaseForm] = useState({
    input: '',
    expectedOutput: '',
    referenceAnswer: '',
    tags: '',
  })

  const datasetsQuery = useQuery({
    queryKey: ['eval', 'datasets', page],
    queryFn: () => getEvalDatasets({ page, size: 10 }),
  })

  const effectiveDatasetId = selectedDatasetId ?? datasetsQuery.data?.records?.[0]?.id

  const casesQuery = useQuery({
    queryKey: ['eval', 'cases', effectiveDatasetId],
    queryFn: () => getEvalCases(effectiveDatasetId!, { page: 1, size: 50 }),
    enabled: !!effectiveDatasetId,
  })

  const addDsMutation = useMutation({
    mutationFn: () => addEvalDataset(dsForm),
    onSuccess: () => {
      setDsOpen(false)
      setDsForm({ name: '', datasetType: 'qa', description: '' })
      toast.success('数据集已创建')
      void qc.invalidateQueries({ queryKey: ['eval', 'datasets'] })
    },
  })

  const addCaseMutation = useMutation({
    mutationFn: () => addEvalCase({ ...caseForm, datasetId: effectiveDatasetId }),
    onSuccess: () => {
      setCaseOpen(false)
      setCaseForm({ input: '', expectedOutput: '', referenceAnswer: '', tags: '' })
      toast.success('样本已添加')
      void qc.invalidateQueries({ queryKey: ['eval', 'cases', effectiveDatasetId] })
    },
  })

  const dsColumns: ColumnDef<EvalDataset>[] = [
    {
      accessorKey: 'name',
      header: '数据集名称',
      cell: ({ row }) => (
        <button
          type="button"
          className="font-medium text-primary hover:underline cursor-pointer"
          onClick={() => setSelectedDatasetId(row.original.id)}
        >
          {row.original.name}
        </button>
      ),
    },
    {
      accessorKey: 'datasetType',
      header: '类型',
      cell: ({ row }) => <Badge variant="outline">{row.original.datasetType}</Badge>,
    },
    {
      accessorKey: 'description',
      header: '描述',
      cell: ({ row }) => row.original.description || '—',
    },
  ]

  const caseColumns: ColumnDef<EvalCase>[] = [
    { accessorKey: 'id', header: 'ID' },
    {
      accessorKey: 'input',
      header: '输入',
      cell: ({ row }) => <span className="line-clamp-2">{row.original.input}</span>,
    },
    {
      accessorKey: 'expectedOutput',
      header: '期望输出',
      cell: ({ row }) => (
        <span className="line-clamp-2 text-ink-muted">{row.original.expectedOutput || '—'}</span>
      ),
    },
    { accessorKey: 'tags', header: '标签', cell: ({ row }) => row.original.tags || '—' },
  ]

  return (
    <PageShell>
      <PageHeader
        title="评测数据集"
        description="维护自动化评测数据集与测试样本"
        actions={
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={!effectiveDatasetId}
              onClick={() => setCaseOpen(true)}
            >
              <Plus className="h-4 w-4" />
              添加样本
            </Button>
            <Button onClick={() => setDsOpen(true)}>
              <Plus className="h-4 w-4" />
              新建数据集
            </Button>
          </div>
        }
      />

      <DataTable
        columns={dsColumns}
        data={datasetsQuery.data?.records ?? []}
        isLoading={datasetsQuery.isLoading}
        pagination={{
          page,
          size: 10,
          total: datasetsQuery.data?.total ?? 0,
          onPageChange: setPage,
        }}
      />

      {effectiveDatasetId ? (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-ink">
            样本列表（数据集 #{effectiveDatasetId}）
          </h2>
          <DataTable
            columns={caseColumns}
            data={casesQuery.data?.records ?? []}
            isLoading={casesQuery.isLoading}
          />
        </div>
      ) : null}

      <Dialog open={dsOpen} onOpenChange={setDsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建评测数据集</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              placeholder="名称"
              value={dsForm.name}
              onChange={(e) => setDsForm((f) => ({ ...f, name: e.target.value }))}
            />
            <Select
              value={dsForm.datasetType}
              onChange={(e) => setDsForm((f) => ({ ...f, datasetType: e.target.value }))}
            >
              <option value="qa">qa</option>
              <option value="rag">rag</option>
              <option value="agent">agent</option>
              <option value="workflow">workflow</option>
            </Select>
            <Textarea
              placeholder="描述"
              value={dsForm.description}
              onChange={(e) => setDsForm((f) => ({ ...f, description: e.target.value }))}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDsOpen(false)}>
              取消
            </Button>
            <Button disabled={addDsMutation.isPending} onClick={() => addDsMutation.mutate()}>
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={caseOpen} onOpenChange={setCaseOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>添加评测样本</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Textarea
              placeholder="输入内容"
              rows={3}
              value={caseForm.input}
              onChange={(e) => setCaseForm((f) => ({ ...f, input: e.target.value }))}
            />
            <Textarea
              placeholder="期望输出"
              rows={3}
              value={caseForm.expectedOutput}
              onChange={(e) => setCaseForm((f) => ({ ...f, expectedOutput: e.target.value }))}
            />
            <Input
              placeholder="标签（逗号分隔）"
              value={caseForm.tags}
              onChange={(e) => setCaseForm((f) => ({ ...f, tags: e.target.value }))}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCaseOpen(false)}>
              取消
            </Button>
            <Button disabled={addCaseMutation.isPending} onClick={() => addCaseMutation.mutate()}>
              添加
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
