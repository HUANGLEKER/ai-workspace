import {
  type McpServer,
  addMcpServer,
  deleteMcpServer,
  listMcpServers,
  testMcpServer,
  updateMcpServer,
} from '@/api/mcp'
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
import type { ColumnDef } from '@tanstack/react-table'
import { Activity, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function McpPage() {
  const qc = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<McpServer | null>(null)
  const [form, setForm] = useState({
    name: '',
    description: '',
    transport: 'sse',
    url: '',
    command: '',
  })

  const query = useQuery({ queryKey: ['mcp', 'servers'], queryFn: listMcpServers })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: McpServer = { ...(editing ?? {}), ...form, enabled: editing?.enabled ?? 1 }
      if (editing?.id) await updateMcpServer(payload)
      else await addMcpServer(payload)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? 'MCP 服务已更新' : 'MCP 服务已注册')
      void qc.invalidateQueries({ queryKey: ['mcp', 'servers'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存失败'),
  })

  const testMutation = useMutation({
    mutationFn: testMcpServer,
    onSuccess: (res) => {
      if (res.reachable) toast.success(`连接正常（${res.latency}ms）`)
      else toast.error(res.message || '连接不可达')
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '探测失败'),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteMcpServer,
    onSuccess: () => {
      toast.success('MCP 服务已删除')
      void qc.invalidateQueries({ queryKey: ['mcp', 'servers'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  })

  const columns: ColumnDef<McpServer>[] = [
    { accessorKey: 'name', header: '服务名称' },
    {
      accessorKey: 'transport',
      header: '传输方式',
      cell: ({ row }) => <Badge variant="outline">{row.original.transport || 'sse'}</Badge>,
    },
    {
      accessorKey: 'url',
      header: '地址 / 命令',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-ink-muted">
          {row.original.transport === 'stdio'
            ? row.original.command || '—'
            : row.original.url || '—'}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => {
        const s = row.original
        return (
          <div className="flex items-center gap-1">
            {s.id && s.transport !== 'stdio' ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={testMutation.isPending}
                onClick={() => testMutation.mutate(s.id!)}
              >
                <Activity className="h-3.5 w-3.5" />
                连通测试
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(s)
                setForm({
                  name: s.name,
                  description: s.description || '',
                  transport: s.transport || 'sse',
                  url: s.url || '',
                  command: s.command || '',
                })
                setDialogOpen(true)
              }}
            >
              编辑
            </Button>
            {s.id ? (
              <Button
                variant="ghost"
                size="sm"
                className="text-danger hover:text-danger"
                onClick={() => {
                  if (window.confirm(`确认删除 MCP 服务「${s.name}」？`))
                    deleteMutation.mutate(s.id!)
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </div>
        )
      },
    },
  ]

  return (
    <PageShell>
      <PageHeader
        title="MCP 服务"
        description="管理 Model Context Protocol 外部工具服务器（仅允许公网 SSE 地址）"
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setForm({ name: '', description: '', transport: 'sse', url: '', command: '' })
              setDialogOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            注册 MCP
          </Button>
        }
      />

      <DataTable columns={columns} data={query.data ?? []} isLoading={query.isLoading} />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑 MCP 服务' : '注册 MCP 服务'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="mcp-name" className="text-xs font-medium text-ink">
                  名称
                </label>
                <Input
                  id="mcp-name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="mcp-tr" className="text-xs font-medium text-ink">
                  传输方式
                </label>
                <Select
                  id="mcp-tr"
                  value={form.transport}
                  onChange={(e) => setForm((f) => ({ ...f, transport: e.target.value }))}
                >
                  <option value="sse">sse</option>
                  <option value="stdio">stdio</option>
                </Select>
              </div>
            </div>
            {form.transport === 'stdio' ? (
              <div className="space-y-1">
                <label htmlFor="mcp-cmd" className="text-xs font-medium text-ink">
                  启动命令
                </label>
                <Input
                  id="mcp-cmd"
                  value={form.command}
                  onChange={(e) => setForm((f) => ({ ...f, command: e.target.value }))}
                />
              </div>
            ) : (
              <div className="space-y-1">
                <label htmlFor="mcp-url" className="text-xs font-medium text-ink">
                  SSE URL
                </label>
                <Input
                  id="mcp-url"
                  value={form.url}
                  onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
                  placeholder="https://mcp.example.com/sse"
                />
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="mcp-desc" className="text-xs font-medium text-ink">
                描述
              </label>
              <Input
                id="mcp-desc"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
