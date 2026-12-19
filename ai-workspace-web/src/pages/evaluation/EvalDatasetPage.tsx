import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addEvalCase,
  addEvalDataset,
  type EvalCase,
  type EvalDataset,
  getEvalCases,
  getEvalDatasets,
} from '@/api/eval'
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
  FormField,
  InlineAlert,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  Select,
  Textarea,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { formatTime, getErrorMessage } from '@/utils/format'

const DATASET_TYPE_META: Record<string, { label: string; variant: BadgeProps['variant'] }> = {
  qa: { label: '问答评测', variant: 'info' },
  rag: { label: 'RAG 检索', variant: 'default' },
  agent: { label: 'Agent 代理', variant: 'warning' },
  workflow: { label: '工作流', variant: 'secondary' },
}

function parseTags(raw?: string): string[] {
  if (!raw) return []
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean)
      }
    } catch {
      // fall through to comma split
    }
  }
  return trimmed
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

export function EvalDatasetPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [casePage, setCasePage] = useState(1)
  const [selectedDatasetId, setSelectedDatasetId] = useState<number | undefined>()

  const [dsOpen, setDsOpen] = useState(false)
  const [caseOpen, setCaseOpen] = useState(false)
  const [dsForm, setDsForm] = useState({ name: '', datasetType: 'qa', description: '' })
  const [dsNameError, setDsNameError] = useState<string | null>(null)
  const [caseForm, setCaseForm] = useState({
    input: '',
    expectedOutput: '',
    referenceAnswer: '',
    tags: '',
  })
  const [caseInputError, setCaseInputError] = useState<string | null>(null)

  const datasetsQuery = useQuery({
    queryKey: ['eval', 'datasets', page, debouncedKeyword],
    queryFn: () =>
      getEvalDatasets({ page, size: 10, keyword: debouncedKeyword.trim() || undefined }),
  })

  const datasetRecords = datasetsQuery.data?.records ?? []
  const effectiveDatasetId =
    selectedDatasetId && datasetRecords.some((d) => d.id === selectedDatasetId)
      ? selectedDatasetId
      : datasetRecords[0]?.id
  const selectedDataset = datasetRecords.find((d) => d.id === effectiveDatasetId)

  const caseScopeKey = `${effectiveDatasetId ?? ''}:${page}:${debouncedKeyword}`
  const prevCaseScopeRef = useRef(caseScopeKey)
  useEffect(() => {
    if (prevCaseScopeRef.current !== caseScopeKey) {
      prevCaseScopeRef.current = caseScopeKey
      setCasePage(1)
    }
  }, [caseScopeKey])

  const casesQuery = useQuery({
    queryKey: ['eval', 'cases', effectiveDatasetId, casePage],
    queryFn: () => getEvalCases(effectiveDatasetId!, { page: casePage, size: 10 }),
    enabled: !!effectiveDatasetId,
  })

  const addDsMutation = useMutation({
    mutationFn: () =>
      addEvalDataset({
        name: dsForm.name.trim(),
        datasetType: dsForm.datasetType,
        description: dsForm.description.trim(),
      }),
    onSuccess: (created) => {
      setDsOpen(false)
      setDsForm({ name: '', datasetType: 'qa', description: '' })
      setDsNameError(null)
      setPage(1)
      if (created?.id) {
        setSelectedDatasetId(created.id)
      }
      setCasePage(1)
      toast.success('数据集已创建')
      void qc.invalidateQueries({ queryKey: ['eval', 'datasets'] })
    },
  })

  const addCaseMutation = useMutation({
    mutationFn: () =>
      addEvalCase({
        datasetId: effectiveDatasetId,
        input: caseForm.input.trim(),
        expectedOutput: caseForm.expectedOutput.trim(),
        referenceAnswer: caseForm.referenceAnswer.trim(),
        tags: caseForm.tags.trim(),
      }),
    onSuccess: () => {
      setCaseOpen(false)
      setCaseForm({ input: '', expectedOutput: '', referenceAnswer: '', tags: '' })
      setCaseInputError(null)
      toast.success('样本已添加')
      void qc.invalidateQueries({ queryKey: ['eval', 'cases', effectiveDatasetId] })
    },
  })

  function openDatasetDialog() {
    addDsMutation.reset()
    setDsNameError(null)
    setDsForm({ name: '', datasetType: 'qa', description: '' })
    setDsOpen(true)
  }

  function openCaseDialog() {
    addCaseMutation.reset()
    setCaseInputError(null)
    setCaseForm({ input: '', expectedOutput: '', referenceAnswer: '', tags: '' })
    setCaseOpen(true)
  }

  function handleCreateDataset() {
    if (!dsForm.name.trim()) {
      setDsNameError('请输入数据集名称')
      return
    }
    setDsNameError(null)
    addDsMutation.mutate()
  }

  function handleAddCase() {
    if (!caseForm.input.trim()) {
      setCaseInputError('请输入评测样本的输入内容')
      return
    }
    setCaseInputError(null)
    addCaseMutation.mutate()
  }

  const dsColumns = useMemo<ColumnDef<EvalDataset>[]>(
    () => [
      {
        accessorKey: 'id',
        header: 'ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-muted tabular-nums">#{row.original.id}</span>
        ),
      },
      {
        accessorKey: 'name',
        header: '数据集名称',
        cell: ({ row }) => {
          const isSelected = row.original.id === effectiveDatasetId
          return (
            <div className="flex items-center gap-2">
              <span
                className={isSelected ? 'font-semibold text-accent-fg' : 'font-medium text-ink'}
              >
                {row.original.name}
              </span>
              {isSelected ? <Badge variant="default">当前查看</Badge> : null}
            </div>
          )
        },
      },
      {
        accessorKey: 'datasetType',
        header: '类型',
        cell: ({ row }) => {
          const meta = DATASET_TYPE_META[row.original.datasetType]
          return (
            <Badge variant={meta?.variant ?? 'outline'}>
              {meta?.label ?? row.original.datasetType}
            </Badge>
          )
        },
      },
      {
        accessorKey: 'description',
        header: '描述',
        cell: ({ row }) => (
          <span className="line-clamp-1 text-xs text-ink-muted">
            {row.original.description || '—'}
          </span>
        ),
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
    ],
    [effectiveDatasetId],
  )

  const caseColumns = useMemo<ColumnDef<EvalCase>[]>(
    () => [
      {
        accessorKey: 'id',
        header: '样本 ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-muted tabular-nums">#{row.original.id}</span>
        ),
      },
      {
        accessorKey: 'input',
        header: '输入内容',
        cell: ({ row }) => (
          <span className="line-clamp-2 max-w-md text-xs leading-5 text-ink">
            {row.original.input}
          </span>
        ),
      },
      {
        accessorKey: 'expectedOutput',
        header: '期望输出',
        cell: ({ row }) => (
          <span className="line-clamp-2 max-w-sm text-xs leading-5 text-ink-muted">
            {row.original.expectedOutput || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'referenceAnswer',
        header: '参考答案',
        cell: ({ row }) => (
          <span className="line-clamp-2 max-w-sm text-xs leading-5 text-ink-muted">
            {row.original.referenceAnswer || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'tags',
        header: '标签',
        cell: ({ row }) => {
          const tags = parseTags(row.original.tags)
          if (tags.length === 0) return <span className="text-ink-muted">—</span>
          return (
            <div className="flex flex-wrap gap-1">
              {tags.map((tag) => (
                <Badge key={tag} variant="secondary">
                  {tag}
                </Badge>
              ))}
            </div>
          )
        },
      },
    ],
    [],
  )

  const selectedTypeMeta = selectedDataset
    ? DATASET_TYPE_META[selectedDataset.datasetType]
    : undefined

  return (
    <PageShell>
      <PageHeader
        title="评测数据集"
        description="维护自动化评测数据集与标准测试样本，点击任意数据集行查看对应样本"
        divided
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" disabled={!effectiveDatasetId} onClick={openCaseDialog}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              添加样本
            </Button>
            <Button onClick={openDatasetDialog}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              新建数据集
            </Button>
          </div>
        }
      />

      <PageToolbar
        left={
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <Input
              size="sm"
              aria-label="搜索数据集"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPage(1)
              }}
              placeholder="按数据集名称搜索…"
              className="pl-8"
            />
          </div>
        }
        right={
          <span className="text-xs text-ink-muted tabular-nums">
            共 {(datasetsQuery.data?.total ?? 0).toLocaleString()} 个数据集
          </span>
        }
      />

      <DataTable
        columns={dsColumns}
        data={datasetRecords}
        getRowId={(row) => String(row.id)}
        selectedRowId={effectiveDatasetId ?? null}
        className="[&_tr[data-selected=true]]:bg-accent [&_tr[data-selected=true]>td:first-child]:shadow-[inset_2px_0_0_var(--c-primary)]"
        onRowClick={(row) => {
          setSelectedDatasetId(row.id)
          setCasePage(1)
        }}
        isLoading={datasetsQuery.isLoading}
        isError={datasetsQuery.isError}
        error={
          datasetsQuery.isError ? getErrorMessage(datasetsQuery.error, '数据集列表加载失败') : null
        }
        onRetry={() => void datasetsQuery.refetch()}
        emptyTitle={debouncedKeyword.trim() ? '未找到匹配的数据集' : '暂无评测数据集'}
        emptyDescription={
          debouncedKeyword.trim()
            ? '请尝试调整搜索关键词'
            : '创建评测数据集并添加测试样本后，即可发起自动化评测实验'
        }
        emptyAction={
          debouncedKeyword.trim() ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setKeyword('')
                setPage(1)
                setCasePage(1)
              }}
            >
              清空搜索
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={openDatasetDialog}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新建数据集
            </Button>
          )
        }
        pagination={{
          page,
          size: 10,
          total: datasetsQuery.data?.total ?? 0,
          onPageChange: setPage,
        }}
      />

      {effectiveDatasetId ? (
        <section className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-ink">
                样本列表：{selectedDataset?.name ?? `数据集 #${effectiveDatasetId}`}
              </h2>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                #{effectiveDatasetId}
              </span>
              {selectedDataset ? (
                <Badge variant={selectedTypeMeta?.variant ?? 'outline'}>
                  {selectedTypeMeta?.label ?? selectedDataset.datasetType}
                </Badge>
              ) : null}
              <span className="text-xs text-ink-muted tabular-nums">
                共 {(casesQuery.data?.total ?? 0).toLocaleString()} 条样本
              </span>
            </div>
            <Button variant="outline" size="xs" onClick={openCaseDialog}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              添加样本
            </Button>
          </div>
          <DataTable
            columns={caseColumns}
            data={casesQuery.data?.records ?? []}
            isLoading={casesQuery.isLoading}
            isError={casesQuery.isError}
            error={
              casesQuery.isError ? getErrorMessage(casesQuery.error, '样本列表加载失败') : null
            }
            onRetry={() => void casesQuery.refetch()}
            emptyTitle="该数据集暂无测试样本"
            emptyDescription="添加输入与期望输出或参考答案，用于评测目标模型表现"
            emptyAction={
              <Button variant="outline" size="sm" onClick={openCaseDialog}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                添加样本
              </Button>
            }
            pagination={{
              page: casePage,
              size: 10,
              total: casesQuery.data?.total ?? 0,
              onPageChange: setCasePage,
            }}
          />
        </section>
      ) : null}

      <Dialog
        open={dsOpen}
        onOpenChange={(next) => {
          if (addDsMutation.isPending) return
          setDsOpen(next)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建评测数据集</DialogTitle>
            <DialogDescription>按评测目标类型组织测试样本集合</DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {addDsMutation.isError ? (
              <InlineAlert variant="danger">
                {getErrorMessage(addDsMutation.error, '创建数据集失败')}
              </InlineAlert>
            ) : null}
            <FormField label="数据集名称" htmlFor="eval-ds-name" required error={dsNameError}>
              <Input
                id="eval-ds-name"
                value={dsForm.name}
                invalid={Boolean(dsNameError)}
                placeholder="例如：客服知识库回归测试集"
                onChange={(e) => {
                  setDsForm((f) => ({ ...f, name: e.target.value }))
                  if (dsNameError && e.target.value.trim()) setDsNameError(null)
                }}
              />
            </FormField>
            <FormField label="数据集类型" htmlFor="eval-ds-type" required>
              <Select
                id="eval-ds-type"
                value={dsForm.datasetType}
                onChange={(e) => setDsForm((f) => ({ ...f, datasetType: e.target.value }))}
              >
                <option value="qa">问答评测</option>
                <option value="rag">RAG 检索</option>
                <option value="agent">Agent 代理</option>
                <option value="workflow">工作流</option>
              </Select>
            </FormField>
            <FormField label="描述" htmlFor="eval-ds-desc">
              <Textarea
                id="eval-ds-desc"
                rows={3}
                placeholder="说明该数据集覆盖的业务场景与评测维度（可选）"
                value={dsForm.description}
                onChange={(e) => setDsForm((f) => ({ ...f, description: e.target.value }))}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={addDsMutation.isPending}
              onClick={() => setDsOpen(false)}
            >
              取消
            </Button>
            <Button size="sm" loading={addDsMutation.isPending} onClick={handleCreateDataset}>
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={caseOpen}
        onOpenChange={(next) => {
          if (addCaseMutation.isPending) return
          setCaseOpen(next)
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>添加评测样本</DialogTitle>
            <DialogDescription>
              目标数据集：{selectedDataset?.name ?? `#${effectiveDatasetId ?? ''}`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {addCaseMutation.isError ? (
              <InlineAlert variant="danger">
                {getErrorMessage(addCaseMutation.error, '添加样本失败')}
              </InlineAlert>
            ) : null}
            <FormField label="输入内容" htmlFor="eval-case-input" required error={caseInputError}>
              <Textarea
                id="eval-case-input"
                rows={3}
                invalid={Boolean(caseInputError)}
                placeholder="输入待测问题或结构化输入文本…"
                value={caseForm.input}
                onChange={(e) => {
                  setCaseForm((f) => ({ ...f, input: e.target.value }))
                  if (caseInputError && e.target.value.trim()) setCaseInputError(null)
                }}
              />
            </FormField>
            <FormField
              label="期望输出"
              htmlFor="eval-case-expected"
              hint="可选，用于规则或精确匹配评分"
            >
              <Textarea
                id="eval-case-expected"
                rows={3}
                placeholder="填写预期标准输出（可选）"
                value={caseForm.expectedOutput}
                onChange={(e) => setCaseForm((f) => ({ ...f, expectedOutput: e.target.value }))}
              />
            </FormField>
            <FormField
              label="参考答案"
              htmlFor="eval-case-ref"
              hint="可选，填写后评审模型将依据参考答案进行语义打分"
            >
              <Textarea
                id="eval-case-ref"
                rows={3}
                placeholder="填写供评审模型参考的标准答案要点（可选）"
                value={caseForm.referenceAnswer}
                onChange={(e) => setCaseForm((f) => ({ ...f, referenceAnswer: e.target.value }))}
              />
            </FormField>
            <FormField
              label="标签"
              htmlFor="eval-case-tags"
              hint="多个标签请使用英文逗号分隔，例如：边界条件,多轮检索"
            >
              <Input
                id="eval-case-tags"
                placeholder="例如：核心场景,合规检查"
                value={caseForm.tags}
                onChange={(e) => setCaseForm((f) => ({ ...f, tags: e.target.value }))}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={addCaseMutation.isPending}
              onClick={() => setCaseOpen(false)}
            >
              取消
            </Button>
            <Button size="sm" loading={addCaseMutation.isPending} onClick={handleAddCase}>
              添加
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
