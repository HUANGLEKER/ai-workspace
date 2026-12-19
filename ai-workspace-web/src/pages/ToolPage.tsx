import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Braces, CheckCircle2, Pencil, Plus, Search, Trash2, XCircle } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { addTool, deleteTool, listTools, type Tool, updateTool } from '@/api/tool'
import {
  Badge,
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
import { getErrorMessage } from '@/utils/format'

const TOOL_TYPE_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'http', label: 'HTTP' },
  { value: 'builtin', label: '内置' },
] as const

function validateJson(text: string): { valid: boolean; error: string | null } {
  const trimmed = text.trim()
  if (!trimmed) return { valid: true, error: null }
  try {
    JSON.parse(trimmed)
    return { valid: true, error: null }
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'JSON 格式无效' }
  }
}

export function ToolPage() {
  const qc = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [typeFilter, setTypeFilter] = useState<'all' | 'http' | 'builtin'>('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Tool | null>(null)
  const [deletingTool, setDeletingTool] = useState<Tool | null>(null)
  const [formError, setFormError] = useState<{ name?: string; endpoint?: string }>({})
  const [form, setForm] = useState({
    name: '',
    description: '',
    toolType: 'http',
    endpoint: '',
    config: '{}',
  })

  const query = useQuery({ queryKey: ['tools'], queryFn: listTools })

  const jsonCheck = useMemo(() => validateJson(form.config), [form.config])

  const filteredData = useMemo(() => {
    const list = query.data ?? []
    const kw = debouncedKeyword.trim().toLowerCase()
    return list.filter((item) => {
      const toolType = (item.toolType || 'http').toLowerCase()
      if (typeFilter !== 'all' && toolType !== typeFilter) return false
      if (!kw) return true
      return (
        item.name.toLowerCase().includes(kw) ||
        (item.endpoint || '').toLowerCase().includes(kw) ||
        (item.description || '').toLowerCase().includes(kw)
      )
    })
  }, [query.data, debouncedKeyword, typeFilter])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: Tool = {
        ...(editing ?? {}),
        name: form.name.trim(),
        description: form.description.trim(),
        toolType: form.toolType,
        endpoint: form.endpoint.trim(),
        config: form.config.trim() || '{}',
        enabled: editing?.enabled ?? 1,
      }
      if (editing?.id) await updateTool(payload)
      else await addTool(payload)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? '工具已更新' : '工具已创建')
      void qc.invalidateQueries({ queryKey: ['tools'] })
    },
    onError: (err) => toast.error(getErrorMessage(err, '保存失败')),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteTool,
    onSuccess: () => {
      setDeletingTool(null)
      toast.success('工具已删除')
      void qc.invalidateQueries({ queryKey: ['tools'] })
    },
    onError: (err) => toast.error(getErrorMessage(err, '删除失败')),
  })

  function openCreate() {
    setEditing(null)
    setFormError({})
    setForm({ name: '', description: '', toolType: 'http', endpoint: '', config: '{}' })
    setDialogOpen(true)
  }

  const openEdit = useCallback((t: Tool) => {
    setEditing(t)
    setFormError({})
    setForm({
      name: t.name,
      description: t.description || '',
      toolType: t.toolType || 'http',
      endpoint: t.endpoint || '',
      config: t.config || '{}',
    })
    setDialogOpen(true)
  }, [])

  function handleSave() {
    const nextErrors: { name?: string; endpoint?: string } = {}
    if (!form.name.trim()) nextErrors.name = '请输入工具名称'
    if (form.toolType === 'http' && !form.endpoint.trim()) {
      nextErrors.endpoint = 'HTTP 类型工具需要填写公网 Endpoint URL'
    }
    setFormError(nextErrors)
    if (Object.keys(nextErrors).length > 0 || !jsonCheck.valid) return
    saveMutation.mutate()
  }

  function formatConfigJson() {
    if (!jsonCheck.valid || !form.config.trim()) return
    try {
      const formatted = JSON.stringify(JSON.parse(form.config), null, 2)
      setForm((f) => ({ ...f, config: formatted }))
    } catch {
      // ignore
    }
  }

  const columns = useMemo<ColumnDef<Tool>[]>(
    () => [
      {
        accessorKey: 'name',
        header: '工具名称',
        cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span>,
      },
      {
        accessorKey: 'toolType',
        header: '类型',
        cell: ({ row }) => (
          <Badge variant="outline">
            {(row.original.toolType || 'http') === 'builtin' ? '内置' : 'HTTP'}
          </Badge>
        ),
      },
      {
        accessorKey: 'endpoint',
        header: '端点',
        cell: ({ row }) => (
          <span className="block max-w-xs truncate font-mono text-xs text-ink-muted">
            {row.original.endpoint || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'enabled',
        header: '状态',
        cell: ({ row }) => <StatusBadge status={row.original.enabled ?? 1} />,
      },
      {
        accessorKey: 'description',
        header: '描述',
        cell: ({ row }) => (
          <span className="line-clamp-1 text-xs text-ink-secondary">
            {row.original.description || '—'}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => {
          const t = row.original
          return (
            <div className="flex items-center gap-1">
              <Tooltip content="编辑工具">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`编辑工具 ${t.name}`}
                  className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                  onClick={() => openEdit(t)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Tooltip>
              {t.id ? (
                <Tooltip content="删除工具">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`删除工具 ${t.name}`}
                    className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:bg-danger-bg focus-visible:text-danger"
                    onClick={() => setDeletingTool(t)}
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
    [openEdit],
  )

  return (
    <PageShell>
      <PageHeader
        title="工具中心"
        description="注册供 Agent 与工作流调用的公网 HTTP 工具及参数 Schema"
        divided
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新建工具
          </Button>
        }
      />

      <PageToolbar
        left={
          <>
            <div className="relative w-64">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <Input
                size="sm"
                aria-label="搜索工具"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="按名称、端点或描述搜索…"
                className="pl-8"
              />
            </div>
            <SegmentedControl
              ariaLabel="按工具类型筛选"
              options={TOOL_TYPE_OPTIONS}
              value={typeFilter}
              onValueChange={(next) => setTypeFilter(next as 'all' | 'http' | 'builtin')}
            />
          </>
        }
        right={
          <span className="text-xs tabular-nums text-ink-muted">
            共 {filteredData.length.toLocaleString()} 个工具
          </span>
        }
      />

      <DataTable
        columns={columns}
        data={filteredData}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error ? getErrorMessage(query.error, '工具列表加载失败') : null}
        onRetry={() => void query.refetch()}
        emptyTitle={debouncedKeyword || typeFilter !== 'all' ? '未找到匹配工具' : '暂无已注册工具'}
        emptyDescription={
          debouncedKeyword || typeFilter !== 'all'
            ? '请尝试调整筛选条件'
            : '点击右上角「新建工具」注册公网 HTTP 接口供 Agent 调用'
        }
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑工具' : '新建工具'}</DialogTitle>
            <DialogDescription>
              HTTP 工具仅允许访问公网地址，参数配置使用标准 JSON Schema
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="名称" htmlFor="tool-name" required error={formError.name}>
                <Input
                  id="tool-name"
                  value={form.name}
                  placeholder="请输入工具名称"
                  invalid={Boolean(formError.name)}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, name: e.target.value }))
                    if (formError.name) setFormError((prev) => ({ ...prev, name: undefined }))
                  }}
                />
              </FormField>
              <FormField label="类型" htmlFor="tool-type">
                <Select
                  id="tool-type"
                  value={form.toolType}
                  onChange={(e) => setForm((f) => ({ ...f, toolType: e.target.value }))}
                >
                  <option value="http">HTTP</option>
                  <option value="builtin">内置工具</option>
                </Select>
              </FormField>
            </div>

            <FormField
              label="公网 Endpoint URL"
              htmlFor="tool-ep"
              required={form.toolType === 'http'}
              error={formError.endpoint}
            >
              <Input
                id="tool-ep"
                value={form.endpoint}
                invalid={Boolean(formError.endpoint)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, endpoint: e.target.value }))
                  if (formError.endpoint) setFormError((prev) => ({ ...prev, endpoint: undefined }))
                }}
                placeholder="https://api.example.com/action"
                className="font-mono text-xs"
              />
            </FormField>

            <FormField label="描述" htmlFor="tool-desc">
              <Input
                id="tool-desc"
                value={form.description}
                placeholder="简要描述工具用途与返回结果"
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </FormField>

            <FormField
              label="参数 Schema (JSON)"
              htmlFor="tool-cfg"
              error={!jsonCheck.valid ? `JSON 语法错误：${jsonCheck.error}` : null}
            >
              <div className="space-y-1.5">
                <Textarea
                  id="tool-cfg"
                  rows={5}
                  className="font-mono text-xs"
                  invalid={!jsonCheck.valid}
                  value={form.config}
                  onChange={(e) => setForm((f) => ({ ...f, config: e.target.value }))}
                />
                <div className="flex items-center justify-between text-xs">
                  {jsonCheck.valid ? (
                    <span className="inline-flex items-center gap-1 text-success">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      JSON 语法有效
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-danger">
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      JSON 语法无效
                    </span>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={!jsonCheck.valid || !form.config.trim()}
                    onClick={formatConfigJson}
                  >
                    <Braces className="h-3 w-3" aria-hidden="true" />
                    格式化 JSON
                  </Button>
                </div>
              </div>
            </FormField>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button
              loading={saveMutation.isPending}
              disabled={!jsonCheck.valid}
              onClick={handleSave}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingTool)}
        onOpenChange={(open) => {
          if (!open) setDeletingTool(null)
        }}
        title="确认删除工具"
        description={
          deletingTool
            ? `确认删除工具「${deletingTool.name}」？已引用该工具的 Agent 将无法继续调用。`
            : undefined
        }
        confirmText="删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingTool?.id) deleteMutation.mutate(deletingTool.id)
        }}
      />
    </PageShell>
  )
}
