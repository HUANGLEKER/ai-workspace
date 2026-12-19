import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Activity, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import {
  addMcpServer,
  deleteMcpServer,
  listMcpServers,
  type McpServer,
  testMcpServer,
  updateMcpServer,
} from '@/api/mcp'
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
  InlineAlert,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  SegmentedControl,
  Select,
  StatusBadge,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { getErrorMessage } from '@/utils/format'

const TRANSPORT_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'sse', label: 'SSE' },
  { value: 'stdio', label: 'stdio' },
] as const

export function McpPage() {
  const qc = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [transportFilter, setTransportFilter] = useState<'all' | 'sse' | 'stdio'>('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<McpServer | null>(null)
  const [deletingServer, setDeletingServer] = useState<McpServer | null>(null)
  const [testingId, setTestingId] = useState<number | null>(null)
  const [formErrors, setFormErrors] = useState<{ name?: string; endpoint?: string }>({})
  const [form, setForm] = useState({
    name: '',
    description: '',
    transport: 'sse',
    url: '',
    command: '',
  })

  const query = useQuery({ queryKey: ['mcp', 'servers'], queryFn: listMcpServers })

  const filteredData = useMemo(() => {
    const list = query.data ?? []
    const kw = debouncedKeyword.trim().toLowerCase()
    return list.filter((item) => {
      const tr = (item.transport || 'sse').toLowerCase()
      if (transportFilter !== 'all' && tr !== transportFilter) return false
      if (!kw) return true
      return (
        item.name.toLowerCase().includes(kw) ||
        (item.url || '').toLowerCase().includes(kw) ||
        (item.command || '').toLowerCase().includes(kw) ||
        (item.description || '').toLowerCase().includes(kw)
      )
    })
  }, [query.data, debouncedKeyword, transportFilter])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: McpServer = {
        ...(editing ?? {}),
        name: form.name.trim(),
        description: form.description.trim(),
        transport: form.transport,
        url: form.url.trim(),
        command: form.command.trim(),
        enabled: editing?.enabled ?? 1,
      }
      if (editing?.id) await updateMcpServer(payload)
      else await addMcpServer(payload)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? 'MCP 服务已更新' : 'MCP 服务已注册')
      void qc.invalidateQueries({ queryKey: ['mcp', 'servers'] })
    },
    onError: (err) => toast.error(getErrorMessage(err, '保存失败')),
  })

  const testMutation = useMutation({
    mutationFn: async (id: number) => {
      setTestingId(id)
      return testMcpServer(id)
    },
    onSuccess: (res) => {
      if (res.reachable) toast.success(`连接正常（${res.latency} ms）`)
      else toast.error(res.message || '连接不可达')
    },
    onError: (err) => toast.error(getErrorMessage(err, '探测失败')),
    onSettled: () => setTestingId(null),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteMcpServer,
    onSuccess: () => {
      setDeletingServer(null)
      toast.success('MCP 服务已删除')
      void qc.invalidateQueries({ queryKey: ['mcp', 'servers'] })
    },
    onError: (err) => toast.error(getErrorMessage(err, '删除失败')),
  })

  function openCreate() {
    setEditing(null)
    setFormErrors({})
    setForm({ name: '', description: '', transport: 'sse', url: '', command: '' })
    setDialogOpen(true)
  }

  const openEdit = useCallback((s: McpServer) => {
    setEditing(s)
    setFormErrors({})
    setForm({
      name: s.name,
      description: s.description || '',
      transport: s.transport || 'sse',
      url: s.url || '',
      command: s.command || '',
    })
    setDialogOpen(true)
  }, [])

  function handleSave() {
    const nextErrors: { name?: string; endpoint?: string } = {}
    if (!form.name.trim()) nextErrors.name = '请输入服务名称'
    if (form.transport === 'stdio' && !form.command.trim()) {
      nextErrors.endpoint = '请输入启动命令'
    } else if (form.transport !== 'stdio' && !form.url.trim()) {
      nextErrors.endpoint = '请输入公网 SSE URL'
    }
    setFormErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    saveMutation.mutate()
  }

  const testMutate = testMutation.mutate
  const testPending = testMutation.isPending

  const columns = useMemo<ColumnDef<McpServer>[]>(
    () => [
      {
        accessorKey: 'name',
        header: '服务名称',
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="font-medium text-ink">{row.original.name}</div>
            {row.original.description ? (
              <div className="line-clamp-1 text-xs text-ink-muted">{row.original.description}</div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: 'transport',
        header: '传输方式',
        cell: ({ row }) => (
          <Badge variant="outline" className="font-mono">
            {row.original.transport || 'sse'}
          </Badge>
        ),
      },
      {
        accessorKey: 'url',
        header: '地址 / 命令',
        cell: ({ row }) => (
          <span className="block max-w-xs truncate font-mono text-xs text-ink-muted">
            {row.original.transport === 'stdio'
              ? row.original.command || '—'
              : row.original.url || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'enabled',
        header: '状态',
        cell: ({ row }) => <StatusBadge status={row.original.enabled ?? 1} />,
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => {
          const s = row.original
          const isTesting = testingId === s.id && testPending
          return (
            <div className="flex items-center gap-1">
              {s.id && s.transport !== 'stdio' ? (
                <Tooltip content="连通测试">
                  <span className="inline-flex">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`测试 MCP 服务 ${s.name}`}
                      className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                      loading={isTesting}
                      disabled={testPending && !isTesting}
                      onClick={() => testMutate(s.id!)}
                    >
                      {isTesting ? null : <Activity className="h-3.5 w-3.5" aria-hidden="true" />}
                    </Button>
                  </span>
                </Tooltip>
              ) : null}
              <Tooltip content="编辑服务">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`编辑 MCP 服务 ${s.name}`}
                  className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                  onClick={() => openEdit(s)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Tooltip>
              {s.id ? (
                <Tooltip content="删除服务">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`删除 MCP 服务 ${s.name}`}
                    className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:bg-danger-bg focus-visible:text-danger"
                    onClick={() => setDeletingServer(s)}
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
    [openEdit, testMutate, testPending, testingId],
  )

  return (
    <PageShell>
      <PageHeader
        title="MCP 服务"
        description="管理外部 MCP 工具服务器（支持公网 SSE 接入与可达性探测）"
        divided
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            注册 MCP
          </Button>
        }
      />

      <InlineAlert variant="info">
        <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-ink">
          stdio
        </code>{' '}
        类型 MCP 仅用于本地调试，工作流节点不会委托执行{' '}
        <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-ink">
          stdio
        </code>{' '}
        MCP；生产环境与工作流调用请配置公网 SSE 地址。
      </InlineAlert>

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
                aria-label="搜索 MCP 服务"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="按名称、地址或描述搜索…"
                className="pl-8"
              />
            </div>
            <SegmentedControl
              ariaLabel="按传输方式筛选"
              options={TRANSPORT_OPTIONS}
              value={transportFilter}
              onValueChange={(next) => setTransportFilter(next as 'all' | 'sse' | 'stdio')}
            />
          </>
        }
        right={
          <span className="text-xs tabular-nums text-ink-muted">
            共 {filteredData.length.toLocaleString()} 个服务
          </span>
        }
      />

      <DataTable
        columns={columns}
        data={filteredData}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error ? getErrorMessage(query.error, 'MCP 服务加载失败') : null}
        onRetry={() => void query.refetch()}
        emptyTitle={
          debouncedKeyword || transportFilter !== 'all' ? '未找到匹配服务' : '暂无已注册 MCP 服务'
        }
        emptyDescription={
          debouncedKeyword || transportFilter !== 'all'
            ? '请尝试调整筛选条件'
            : '点击右上角「注册 MCP」接入外部 SSE 工具服务器'
        }
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑 MCP 服务' : '注册 MCP 服务'}</DialogTitle>
            <DialogDescription>
              按当前用户归属隔离，仅公网 SSE 服务支持连通性探测与工作流委托调用
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="名称" htmlFor="mcp-name" required error={formErrors.name}>
                <Input
                  id="mcp-name"
                  value={form.name}
                  placeholder="请输入服务名称"
                  invalid={Boolean(formErrors.name)}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, name: e.target.value }))
                    if (formErrors.name) setFormErrors((prev) => ({ ...prev, name: undefined }))
                  }}
                />
              </FormField>
              <FormField label="传输方式" htmlFor="mcp-tr">
                <Select
                  id="mcp-tr"
                  value={form.transport}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, transport: e.target.value }))
                    setFormErrors((prev) => ({ ...prev, endpoint: undefined }))
                  }}
                >
                  <option value="sse">SSE</option>
                  <option value="stdio">stdio</option>
                </Select>
              </FormField>
            </div>

            {form.transport === 'stdio' ? (
              <>
                <InlineAlert variant="warning">
                  <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-ink">
                    stdio
                  </code>{' '}
                  仅适用于本地调试场景，工作流节点不会执行该类型服务。
                </InlineAlert>
                <FormField label="启动命令" htmlFor="mcp-cmd" required error={formErrors.endpoint}>
                  <Input
                    id="mcp-cmd"
                    value={form.command}
                    invalid={Boolean(formErrors.endpoint)}
                    placeholder="请输入本地启动命令"
                    className="font-mono text-xs"
                    onChange={(e) => {
                      setForm((f) => ({ ...f, command: e.target.value }))
                      if (formErrors.endpoint) {
                        setFormErrors((prev) => ({ ...prev, endpoint: undefined }))
                      }
                    }}
                  />
                </FormField>
              </>
            ) : (
              <FormField label="SSE URL" htmlFor="mcp-url" required error={formErrors.endpoint}>
                <Input
                  id="mcp-url"
                  value={form.url}
                  invalid={Boolean(formErrors.endpoint)}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, url: e.target.value }))
                    if (formErrors.endpoint) {
                      setFormErrors((prev) => ({ ...prev, endpoint: undefined }))
                    }
                  }}
                  placeholder="https://mcp.example.com/sse"
                  className="font-mono text-xs"
                />
              </FormField>
            )}

            <FormField label="描述" htmlFor="mcp-desc">
              <Input
                id="mcp-desc"
                value={form.description}
                placeholder="简要说明该 MCP 服务提供的工具能力"
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button loading={saveMutation.isPending} onClick={handleSave}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingServer)}
        onOpenChange={(open) => {
          if (!open) setDeletingServer(null)
        }}
        title="确认删除 MCP 服务"
        description={
          deletingServer
            ? `确认删除 MCP 服务「${deletingServer.name}」？已绑定该服务的 Agent 将不再加载其工具。`
            : undefined
        }
        confirmText="删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingServer?.id) deleteMutation.mutate(deletingServer.id)
        }}
      />
    </PageShell>
  )
}
