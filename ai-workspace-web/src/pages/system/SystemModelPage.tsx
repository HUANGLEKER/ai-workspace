import { addModel, deleteModel, pageModels, toggleModelStatus, updateModel } from '@/api/chat'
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
  toast,
} from '@/components/ui'
import type { ChatModel } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus, Power, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function SystemModelPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ChatModel | null>(null)
  const [form, setForm] = useState({
    modelName: '',
    provider: 'openai',
    apiUrl: '',
    apiKey: '',
  })

  const query = useQuery({
    queryKey: ['system', 'models', page, keyword],
    queryFn: () => pageModels({ page, size: 10, modelName: keyword || undefined }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: ChatModel = {
        ...(editing ?? {}),
        modelName: form.modelName.trim(),
        provider: form.provider.trim(),
        apiUrl: form.apiUrl.trim() || undefined,
        apiKey: form.apiKey.trim() || undefined,
        enabled: editing?.enabled ?? 1,
      }
      if (editing?.id) await updateModel(payload)
      else await addModel(payload)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? '模型已更新' : '模型已添加')
      void qc.invalidateQueries({ queryKey: ['system', 'models'] })
    },
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: number }) =>
      toggleModelStatus(id, enabled),
    onSuccess: () => {
      toast.success('模型状态已更新')
      void qc.invalidateQueries({ queryKey: ['system', 'models'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteModel,
    onSuccess: () => {
      toast.success('模型已删除')
      void qc.invalidateQueries({ queryKey: ['system', 'models'] })
    },
  })

  function openCreate() {
    setEditing(null)
    setForm({ modelName: '', provider: 'openai', apiUrl: '', apiKey: '' })
    setDialogOpen(true)
  }

  function openEdit(m: ChatModel) {
    setEditing(m)
    setForm({
      modelName: m.modelName,
      provider: m.provider || 'openai',
      apiUrl: m.apiUrl || '',
      apiKey: '',
    })
    setDialogOpen(true)
  }

  const columns: ColumnDef<ChatModel>[] = [
    { accessorKey: 'modelName', header: '模型标识' },
    {
      accessorKey: 'provider',
      header: 'Provider',
      cell: ({ row }) => <Badge variant="outline">{row.original.provider || 'default'}</Badge>,
    },
    {
      accessorKey: 'apiUrl',
      header: 'API URL',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-ink-muted">{row.original.apiUrl || '默认'}</span>
      ),
    },
    {
      accessorKey: 'enabled',
      header: '状态',
      cell: ({ row }) => (
        <Badge variant={row.original.enabled === 1 ? 'success' : 'secondary'}>
          {row.original.enabled === 1 ? '已启用' : '已禁用'}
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
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => openEdit(m)}>
              编辑
            </Button>
            {m.id ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    toggleMutation.mutate({ id: m.id!, enabled: m.enabled === 1 ? 0 : 1 })
                  }
                >
                  <Power className="h-3.5 w-3.5" />
                  {m.enabled === 1 ? '禁用' : '启用'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger hover:text-danger"
                  onClick={() => {
                    if (window.confirm(`确认删除模型「${m.modelName}」？`)) {
                      deleteMutation.mutate(m.id!)
                    }
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </>
            ) : null}
          </div>
        )
      },
    },
  ]

  return (
    <PageShell>
      <PageHeader
        title="模型管理"
        description="统一管理 LLM Provider 与加密落库的模型凭据"
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            新增模型
          </Button>
        }
      />

      <div className="relative w-64">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <Input
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value)
            setPage(1)
          }}
          placeholder="搜索模型名称…"
          className="pl-9"
        />
      </div>

      <DataTable
        columns={columns}
        data={query.data?.records ?? []}
        isLoading={query.isLoading}
        pagination={{
          page,
          size: 10,
          total: query.data?.total ?? 0,
          onPageChange: setPage,
        }}
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑模型' : '新增模型'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="m-name" className="text-xs font-medium text-ink">
                模型标识
              </label>
              <Input
                id="m-name"
                value={form.modelName}
                onChange={(e) => setForm((f) => ({ ...f, modelName: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="m-provider" className="text-xs font-medium text-ink">
                Provider
              </label>
              <Input
                id="m-provider"
                value={form.provider}
                onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="m-base" className="text-xs font-medium text-ink">
                API URL（可选）
              </label>
              <Input
                id="m-base"
                value={form.apiUrl}
                onChange={(e) => setForm((f) => ({ ...f, apiUrl: e.target.value }))}
                placeholder="https://api.openai.com/v1"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="m-key" className="text-xs font-medium text-ink">
                {editing ? 'API Key（留空保持不变）' : 'API Key'}
              </label>
              <Input
                id="m-key"
                type="password"
                value={form.apiKey}
                onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              {saveMutation.isPending ? '保存中…' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
