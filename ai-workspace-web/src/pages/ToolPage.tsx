import { type Tool, addTool, deleteTool, listTools, updateTool } from '@/api/tool'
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
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function ToolPage() {
  const qc = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Tool | null>(null)
  const [form, setForm] = useState({
    name: '',
    description: '',
    toolType: 'http',
    endpoint: '',
    config: '{}',
  })

  const query = useQuery({ queryKey: ['tools'], queryFn: listTools })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: Tool = { ...(editing ?? {}), ...form, enabled: editing?.enabled ?? 1 }
      if (editing?.id) await updateTool(payload)
      else await addTool(payload)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? '工具已更新' : '工具已创建')
      void qc.invalidateQueries({ queryKey: ['tools'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存失败'),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteTool,
    onSuccess: () => {
      toast.success('工具已删除')
      void qc.invalidateQueries({ queryKey: ['tools'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  })

  const columns: ColumnDef<Tool>[] = [
    { accessorKey: 'name', header: '工具名称' },
    {
      accessorKey: 'toolType',
      header: '类型',
      cell: ({ row }) => <Badge variant="outline">{row.original.toolType || 'http'}</Badge>,
    },
    {
      accessorKey: 'endpoint',
      header: '端点',
      cell: ({ row }) => (
        <span className="max-w-xs truncate block text-xs font-mono text-ink-muted">
          {row.original.endpoint || '—'}
        </span>
      ),
    },
    {
      accessorKey: 'description',
      header: '描述',
      cell: ({ row }) => (
        <span className="line-clamp-1 text-ink-muted">{row.original.description || '—'}</span>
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
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(t)
                setForm({
                  name: t.name,
                  description: t.description || '',
                  toolType: t.toolType || 'http',
                  endpoint: t.endpoint || '',
                  config: t.config || '{}',
                })
                setDialogOpen(true)
              }}
            >
              编辑
            </Button>
            {t.id ? (
              <Button
                variant="ghost"
                size="sm"
                className="text-danger hover:text-danger"
                onClick={() => {
                  if (window.confirm(`确认删除工具「${t.name}」？`)) deleteMutation.mutate(t.id!)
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
        title="工具中心"
        description="注册供 Agent 与工作流调用的公网 HTTP 工具及参数 Schema"
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setForm({ name: '', description: '', toolType: 'http', endpoint: '', config: '{}' })
              setDialogOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            新建工具
          </Button>
        }
      />

      <DataTable columns={columns} data={query.data ?? []} isLoading={query.isLoading} />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑工具' : '新建工具'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="tool-name" className="text-xs font-medium text-ink">
                  名称
                </label>
                <Input
                  id="tool-name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="tool-type" className="text-xs font-medium text-ink">
                  类型
                </label>
                <Select
                  id="tool-type"
                  value={form.toolType}
                  onChange={(e) => setForm((f) => ({ ...f, toolType: e.target.value }))}
                >
                  <option value="http">http</option>
                  <option value="builtin">builtin</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="tool-ep" className="text-xs font-medium text-ink">
                公网 Endpoint URL
              </label>
              <Input
                id="tool-ep"
                value={form.endpoint}
                onChange={(e) => setForm((f) => ({ ...f, endpoint: e.target.value }))}
                placeholder="https://api.example.com/action"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="tool-desc" className="text-xs font-medium text-ink">
                描述
              </label>
              <Input
                id="tool-desc"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="tool-cfg" className="text-xs font-medium text-ink">
                参数 Schema (JSON)
              </label>
              <Textarea
                id="tool-cfg"
                rows={4}
                className="font-mono text-xs"
                value={form.config}
                onChange={(e) => setForm((f) => ({ ...f, config: e.target.value }))}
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
