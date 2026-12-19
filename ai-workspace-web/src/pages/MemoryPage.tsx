import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Ban, CheckCircle2, Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import {
  addMemory,
  deleteMemory,
  disableMemory,
  type MemoryItem,
  type MemoryUpdatePayload,
  pageMemories,
  updateMemory,
} from '@/api/memory'
import {
  Badge,
  type BadgeProps,
  Button,
  ConfirmDialog,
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
  SegmentedControl,
  Select,
  StatusBadge,
  Textarea,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { formatTime, getErrorMessage } from '@/utils/format'

const MEMORY_TYPE_META: Record<string, { label: string; variant: BadgeProps['variant'] }> = {
  fact: { label: '事实', variant: 'info' },
  preference: { label: '偏好', variant: 'default' },
  instruction: { label: '指令', variant: 'warning' },
}

const SCOPE_TYPE_META: Record<string, { label: string; variant: BadgeProps['variant'] }> = {
  global: { label: '全局', variant: 'secondary' },
  chat: { label: '对话', variant: 'outline' },
  rag: { label: '知识库', variant: 'outline' },
}

const SCOPE_FILTER_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'global', label: '全局' },
  { value: 'chat', label: '对话' },
  { value: 'rag', label: '知识库' },
] as const

type ScopeFilterValue = (typeof SCOPE_FILTER_OPTIONS)[number]['value']

export function MemoryPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [memoryTypeFilter, setMemoryTypeFilter] = useState('')
  const [scopeTypeFilter, setScopeTypeFilter] = useState<ScopeFilterValue>('')
  const [statusFilter, setStatusFilter] = useState('')

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<MemoryItem | null>(null)
  const [form, setForm] = useState({
    title: '',
    content: '',
    memoryType: 'fact',
    scopeType: 'global',
  })
  const [contentError, setContentError] = useState<string | null>(null)
  const [disableTarget, setDisableTarget] = useState<MemoryItem | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<MemoryItem | null>(null)

  const parsedStatus = statusFilter === '' ? undefined : Number(statusFilter)

  const query = useQuery({
    queryKey: ['memories', page, debouncedKeyword, memoryTypeFilter, scopeTypeFilter, statusFilter],
    queryFn: () =>
      pageMemories({
        page,
        size: 10,
        keyword: debouncedKeyword.trim() || undefined,
        memoryType: memoryTypeFilter || undefined,
        scopeType: scopeTypeFilter || undefined,
        status: parsedStatus,
      }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        title: form.title.trim() || undefined,
        content: form.content.trim(),
        memoryType: form.memoryType,
        scopeType: form.scopeType,
      }
      if (editing?.id) {
        await updateMemory(editing.id, {
          ...payload,
          scopeId: editing.scopeId,
          sourceType: editing.sourceType,
          sourceId: editing.sourceId,
          confidence: editing.confidence,
        })
      } else {
        await addMemory(payload)
      }
    },
    onSuccess: () => {
      setDialogOpen(false)
      setContentError(null)
      toast.success(editing ? '记忆已更新' : '记忆已创建')
      void qc.invalidateQueries({ queryKey: ['memories'] })
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  })

  const disableMutation = useMutation({
    mutationFn: disableMemory,
    onSuccess: () => {
      setDisableTarget(null)
      toast.success('记忆已停用')
      void qc.invalidateQueries({ queryKey: ['memories'] })
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  })

  const enableMutation = useMutation({
    mutationFn: async (item: MemoryItem) => {
      if (!item.id) return
      await updateMemory(item.id, {
        title: item.title,
        content: item.content,
        memoryType: item.memoryType,
        scopeType: item.scopeType,
        scopeId: item.scopeId,
        sourceType: item.sourceType,
        sourceId: item.sourceId,
        confidence: item.confidence,
        status: 1,
      } as MemoryUpdatePayload)
    },
    onSuccess: () => {
      toast.success('记忆已重新启用')
      void qc.invalidateQueries({ queryKey: ['memories'] })
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteMemory,
    onSuccess: () => {
      setDeleteTarget(null)
      toast.success('记忆已删除')
      void qc.invalidateQueries({ queryKey: ['memories'] })
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  })

  const hasFilters = Boolean(keyword.trim() || memoryTypeFilter || scopeTypeFilter || statusFilter)

  function clearFilters() {
    setKeyword('')
    setMemoryTypeFilter('')
    setScopeTypeFilter('')
    setStatusFilter('')
    setPage(1)
  }

  const resetSaveMutation = saveMutation.reset
  const triggerEnableMemory = enableMutation.mutate
  const enablingId = enableMutation.isPending ? enableMutation.variables?.id : undefined

  function openCreateDialog() {
    resetSaveMutation()
    setEditing(null)
    setForm({ title: '', content: '', memoryType: 'fact', scopeType: 'global' })
    setContentError(null)
    setDialogOpen(true)
  }

  const openEditDialog = useCallback(
    (m: MemoryItem) => {
      resetSaveMutation()
      setEditing(m)
      setForm({
        title: m.title || '',
        content: m.content,
        memoryType: m.memoryType,
        scopeType: m.scopeType,
      })
      setContentError(null)
      setDialogOpen(true)
    },
    [resetSaveMutation],
  )

  function handleSubmit() {
    if (!form.content.trim()) {
      setContentError('请输入记忆正文内容')
      return
    }
    setContentError(null)
    saveMutation.mutate()
  }

  const columns = useMemo<ColumnDef<MemoryItem>[]>(
    () => [
      {
        accessorKey: 'title',
        header: '标题 / 摘要',
        cell: ({ row }) => (
          <div className="max-w-md space-y-0.5">
            <div className="font-medium text-ink">{row.original.title || '未命名记忆'}</div>
            <div className="line-clamp-2 text-xs text-ink-muted">{row.original.content}</div>
          </div>
        ),
      },
      {
        accessorKey: 'memoryType',
        header: '类型',
        cell: ({ row }) => {
          const meta = MEMORY_TYPE_META[row.original.memoryType]
          return (
            <Badge variant={meta?.variant ?? 'outline'}>
              {meta?.label ?? row.original.memoryType}
            </Badge>
          )
        },
      },
      {
        accessorKey: 'scopeType',
        header: '作用域',
        cell: ({ row }) => {
          const meta = SCOPE_TYPE_META[row.original.scopeType]
          return (
            <Badge variant={meta?.variant ?? 'secondary'}>
              {meta?.label ?? row.original.scopeType}
            </Badge>
          )
        },
      },
      {
        accessorKey: 'status',
        header: '状态',
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: 'updateTime',
        header: '更新时间',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            {formatTime(row.original.updateTime || row.original.createTime)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original
          const label = m.title || '该条记忆'
          const isEnabled = m.status === 1
          return (
            <div className="flex items-center gap-0.5">
              <Tooltip content="编辑记忆">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`编辑记忆「${label}」`}
                  className="text-ink-muted hover:bg-surface-hover hover:text-primary-text focus-visible:text-primary-text"
                  onClick={() => openEditDialog(m)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Tooltip>
              {m.id && isEnabled ? (
                <Tooltip content="停用记忆">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`停用记忆「${label}」`}
                    className="text-ink-muted hover:bg-warning-bg hover:text-warning focus-visible:text-warning"
                    onClick={() => setDisableTarget(m)}
                  >
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </Tooltip>
              ) : m.id ? (
                <Tooltip content="重新启用记忆">
                  <span className="inline-flex">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`重新启用记忆「${label}」`}
                      className="text-ink-muted hover:bg-success-bg hover:text-success focus-visible:text-success"
                      disabled={enablingId === m.id}
                      onClick={() => triggerEnableMemory(m)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </span>
                </Tooltip>
              ) : null}
              {m.id ? (
                <Tooltip content="删除记忆">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`删除记忆「${label}」`}
                    className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:text-danger"
                    onClick={() => setDeleteTarget(m)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </Tooltip>
              ) : null}
            </div>
          )
        },
      },
    ],
    [openEditDialog, triggerEnableMemory, enablingId],
  )

  return (
    <PageShell>
      <PageHeader
        title="记忆中心"
        description="按用户隔离的长期记忆条目，支持语义召回、作用域过滤与停用控制"
        divided
        actions={
          <Button onClick={openCreateDialog}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新增记忆
          </Button>
        }
      />

      <PageToolbar
        left={
          <>
            <div className="relative w-full sm:w-60">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <Input
                size="sm"
                aria-label="搜索记忆内容"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value)
                  setPage(1)
                }}
                placeholder="搜索记忆标题或内容…"
                className="pl-8"
              />
            </div>
            <SegmentedControl
              ariaLabel="按作用域筛选"
              size="sm"
              options={SCOPE_FILTER_OPTIONS}
              value={scopeTypeFilter}
              onValueChange={(next) => {
                setScopeTypeFilter(next)
                setPage(1)
              }}
            />
            <div className="w-28">
              <Select
                size="sm"
                aria-label="按记忆类型筛选"
                value={memoryTypeFilter}
                onChange={(e) => {
                  setMemoryTypeFilter(e.target.value)
                  setPage(1)
                }}
              >
                <option value="">全部类型</option>
                <option value="fact">事实</option>
                <option value="preference">偏好</option>
                <option value="instruction">指令</option>
              </Select>
            </div>
            <div className="w-28">
              <Select
                size="sm"
                aria-label="按启用状态筛选"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value)
                  setPage(1)
                }}
              >
                <option value="">全部状态</option>
                <option value="1">已启用</option>
                <option value="0">已停用</option>
              </Select>
            </div>
          </>
        }
        right={
          hasFilters ? (
            <Button variant="ghost" size="xs" onClick={clearFilters}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              重置筛选
            </Button>
          ) : null
        }
      />

      <DataTable
        columns={columns}
        data={query.data?.records ?? []}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.isError ? getErrorMessage(query.error, '记忆列表加载失败') : null}
        onRetry={() => void query.refetch()}
        emptyTitle={hasFilters ? '未找到匹配的记忆条目' : '暂无长期记忆'}
        emptyDescription={
          hasFilters
            ? '请尝试调整筛选条件或重置搜索'
            : '新增偏好、事实或指令记忆，开启记忆增强后可在对话与知识库问答中自动召回'
        }
        emptyAction={
          hasFilters ? (
            <Button variant="outline" size="sm" onClick={clearFilters}>
              清空筛选
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={openCreateDialog}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新增记忆
            </Button>
          )
        }
        pagination={{ page, size: 10, total: query.data?.total ?? 0, onPageChange: setPage }}
      />

      <Dialog
        open={dialogOpen}
        onOpenChange={(next) => {
          if (saveMutation.isPending) return
          setDialogOpen(next)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑记忆' : '新增记忆'}</DialogTitle>
            <DialogDescription>
              记忆归属当前账号私有，支持按作用域在对应场景中被检索召回
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {saveMutation.isError ? (
              <InlineAlert variant="danger">{getErrorMessage(saveMutation.error)}</InlineAlert>
            ) : null}
            <FormField label="标题" htmlFor="mem-title" hint="可选，便于快速识别记忆主题">
              <Input
                id="mem-title"
                value={form.title}
                placeholder="例如：代码输出语言偏好"
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </FormField>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="记忆类型" htmlFor="mem-type" required>
                <Select
                  id="mem-type"
                  value={form.memoryType}
                  onChange={(e) => setForm((f) => ({ ...f, memoryType: e.target.value }))}
                >
                  <option value="fact">事实</option>
                  <option value="preference">偏好</option>
                  <option value="instruction">指令</option>
                </Select>
              </FormField>
              <FormField label="作用域" htmlFor="mem-scope" required>
                <Select
                  id="mem-scope"
                  value={form.scopeType}
                  onChange={(e) => setForm((f) => ({ ...f, scopeType: e.target.value }))}
                >
                  <option value="global">全局</option>
                  <option value="chat">对话</option>
                  <option value="rag">知识库问答</option>
                </Select>
              </FormField>
            </div>
            <FormField label="记忆正文" htmlFor="mem-content" required error={contentError}>
              <Textarea
                id="mem-content"
                rows={4}
                value={form.content}
                invalid={Boolean(contentError)}
                placeholder="描述希望模型长期记住的事实、偏好或规则…"
                onChange={(e) => {
                  setForm((f) => ({ ...f, content: e.target.value }))
                  if (contentError && e.target.value.trim()) setContentError(null)
                }}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={saveMutation.isPending}
              onClick={() => setDialogOpen(false)}
            >
              取消
            </Button>
            <Button size="sm" loading={saveMutation.isPending} onClick={handleSubmit}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(disableTarget)}
        onOpenChange={(open) => {
          if (!open) setDisableTarget(null)
        }}
        title="停用记忆"
        description={
          disableTarget
            ? `确认停用记忆「${disableTarget.title || '未命名记忆'}」？停用后该记忆不会再被对话或知识库召回。`
            : undefined
        }
        confirmText="确认停用"
        variant="default"
        loading={disableMutation.isPending}
        onConfirm={() => {
          if (disableTarget?.id) disableMutation.mutate(disableTarget.id)
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title="删除记忆"
        description={
          deleteTarget
            ? `确认删除记忆「${deleteTarget.title || '未命名记忆'}」？删除后无法恢复。`
            : undefined
        }
        confirmText="确认删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget?.id) deleteMutation.mutate(deleteTarget.id)
        }}
      />
    </PageShell>
  )
}
