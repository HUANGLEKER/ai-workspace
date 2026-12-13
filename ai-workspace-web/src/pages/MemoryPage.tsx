import {
  type MemoryItem,
  addMemory,
  deleteMemory,
  disableMemory,
  pageMemories,
  updateMemory,
} from '@/api/memory'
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
import { Ban, Plus, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function MemoryPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<MemoryItem | null>(null)
  const [form, setForm] = useState({
    title: '',
    content: '',
    memoryType: 'fact',
    scopeType: 'global',
  })

  const query = useQuery({
    queryKey: ['memories', page, keyword],
    queryFn: () => pageMemories({ page, size: 10, keyword: keyword || undefined }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing?.id) {
        await updateMemory(editing.id, form)
      } else {
        await addMemory(form)
      }
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? '记忆已更新' : '记忆已创建')
      void qc.invalidateQueries({ queryKey: ['memories'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '操作失败'),
  })

  const disableMutation = useMutation({
    mutationFn: disableMemory,
    onSuccess: () => {
      toast.success('记忆已禁用')
      void qc.invalidateQueries({ queryKey: ['memories'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '操作失败'),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteMemory,
    onSuccess: () => {
      toast.success('记忆已删除')
      void qc.invalidateQueries({ queryKey: ['memories'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '操作失败'),
  })

  const columns: ColumnDef<MemoryItem>[] = [
    {
      accessorKey: 'title',
      header: '标题 / 摘要',
      cell: ({ row }) => (
        <div className="max-w-md">
          <div className="font-medium text-ink">{row.original.title || '未命名记忆'}</div>
          <div className="line-clamp-2 text-xs text-ink-muted">{row.original.content}</div>
        </div>
      ),
    },
    {
      accessorKey: 'memoryType',
      header: '类型',
      cell: ({ row }) => <Badge variant="outline">{row.original.memoryType}</Badge>,
    },
    {
      accessorKey: 'scopeType',
      header: '作用域',
      cell: ({ row }) => <Badge variant="secondary">{row.original.scopeType}</Badge>,
    },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => (
        <Badge variant={row.original.status === 1 ? 'success' : 'secondary'}>
          {row.original.status === 1 ? '启用' : '已禁用'}
        </Badge>
      ),
    },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => {
        const m = row.original
        return (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(m)
                setForm({
                  title: m.title || '',
                  content: m.content,
                  memoryType: m.memoryType,
                  scopeType: m.scopeType,
                })
                setDialogOpen(true)
              }}
            >
              编辑
            </Button>
            {m.id && m.status === 1 ? (
              <Button variant="ghost" size="sm" onClick={() => disableMutation.mutate(m.id!)}>
                <Ban className="h-3.5 w-3.5" />
                禁用
              </Button>
            ) : null}
            {m.id ? (
              <Button
                variant="ghost"
                size="sm"
                className="text-danger hover:text-danger"
                onClick={() => {
                  if (window.confirm('确认删除该条记忆？')) deleteMutation.mutate(m.id!)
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
        title="记忆中心"
        description="按用户隔离的长期记忆条目，支持语义召回与禁用过滤"
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setForm({ title: '', content: '', memoryType: 'fact', scopeType: 'global' })
              setDialogOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            新增记忆
          </Button>
        }
      />

      <div className="relative w-72">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <Input
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value)
            setPage(1)
          }}
          placeholder="搜索记忆内容…"
          className="pl-9"
        />
      </div>

      <DataTable
        columns={columns}
        data={query.data?.records ?? []}
        isLoading={query.isLoading}
        pagination={{ page, size: 10, total: query.data?.total ?? 0, onPageChange: setPage }}
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑记忆' : '新增记忆'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="mem-title" className="text-xs font-medium text-ink">
                标题
              </label>
              <Input
                id="mem-title"
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="mem-type" className="text-xs font-medium text-ink">
                  类型
                </label>
                <Select
                  id="mem-type"
                  value={form.memoryType}
                  onChange={(e) => setForm((f) => ({ ...f, memoryType: e.target.value }))}
                >
                  <option value="fact">fact</option>
                  <option value="preference">preference</option>
                  <option value="instruction">instruction</option>
                </Select>
              </div>
              <div className="space-y-1">
                <label htmlFor="mem-scope" className="text-xs font-medium text-ink">
                  作用域
                </label>
                <Select
                  id="mem-scope"
                  value={form.scopeType}
                  onChange={(e) => setForm((f) => ({ ...f, scopeType: e.target.value }))}
                >
                  <option value="global">global</option>
                  <option value="chat">chat</option>
                  <option value="rag">rag</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="mem-content" className="text-xs font-medium text-ink">
                内容
              </label>
              <Textarea
                id="mem-content"
                rows={4}
                value={form.content}
                onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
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
