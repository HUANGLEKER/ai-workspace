import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Pencil, Plus, Power, Search, Trash2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { addModel, deleteModel, pageModels, toggleModelStatus, updateModel } from '@/api/chat'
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
  StatusBadge,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import type { ChatModel } from '@/types'
import { getErrorMessage } from '@/utils/format'

const PROVIDER_PRESETS = [
  { key: 'openai', label: 'OpenAI', defaultUrl: 'https://api.openai.com/v1' },
  { key: 'anthropic', label: 'Anthropic', defaultUrl: 'https://api.anthropic.com/v1' },
  { key: 'deepseek', label: 'DeepSeek', defaultUrl: 'https://api.deepseek.com/v1' },
  { key: 'qwen', label: 'Qwen', defaultUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { key: 'ollama', label: 'Ollama', defaultUrl: '' },
  { key: 'custom', label: '自定义', defaultUrl: '' },
] as const

export function SystemModelPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ChatModel | null>(null)
  const [deletingModel, setDeletingModel] = useState<ChatModel | null>(null)
  const [formErrors, setFormErrors] = useState<{
    modelName?: string
    provider?: string
    apiUrl?: string
    apiKey?: string
  }>({})
  const [form, setForm] = useState({
    modelName: '',
    provider: 'openai',
    apiUrl: '',
    apiKey: '',
  })

  const query = useQuery({
    queryKey: ['system', 'models', page, debouncedKeyword],
    queryFn: () => pageModels({ page, size: 10, modelName: debouncedKeyword || undefined }),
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
      setDeletingModel(null)
      toast.success('模型已删除')
      void qc.invalidateQueries({ queryKey: ['system', 'models'] })
    },
  })

  function openCreate() {
    setEditing(null)
    setFormErrors({})
    setForm({ modelName: '', provider: 'openai', apiUrl: '', apiKey: '' })
    setDialogOpen(true)
  }

  const openEdit = useCallback((m: ChatModel) => {
    setEditing(m)
    setFormErrors({})
    setForm({
      modelName: m.modelName,
      provider: m.provider || 'openai',
      apiUrl: m.apiUrl || '',
      apiKey: '',
    })
    setDialogOpen(true)
  }, [])

  function handleSave() {
    const nextErrors: typeof formErrors = {}
    const trimmedUrl = form.apiUrl.trim()
    const trimmedKey = form.apiKey.trim()
    if (!form.modelName.trim()) nextErrors.modelName = '请输入模型标识'
    if (!form.provider.trim()) nextErrors.provider = '请输入或选择 Provider'

    if (!editing) {
      if (trimmedUrl && !trimmedKey) {
        nextErrors.apiKey = '配置自定义 API URL 时必须同时填写对应的 API 密钥'
      } else if (!trimmedUrl && trimmedKey) {
        nextErrors.apiUrl = '配置自定义 API 密钥时必须同时填写对应的 API URL'
      }
    } else if (trimmedUrl && !editing.apiUrl && !trimmedKey) {
      nextErrors.apiKey = '新增自定义 API URL 时必须同时填写对应的 API 密钥'
    } else if (!trimmedUrl && trimmedKey) {
      nextErrors.apiUrl = '配置自定义 API 密钥时必须同时填写对应的 API URL'
    }

    setFormErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    saveMutation.mutate()
  }

  const activePresetKey =
    PROVIDER_PRESETS.find((p) => p.key !== 'custom' && p.key === form.provider.trim().toLowerCase())
      ?.key ?? 'custom'

  const toggleMutate = toggleMutation.mutate
  const togglePending = toggleMutation.isPending

  const columns = useMemo<ColumnDef<ChatModel>[]>(
    () => [
      {
        accessorKey: 'modelName',
        header: '模型标识',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-ink">{row.original.modelName}</span>
        ),
      },
      {
        accessorKey: 'provider',
        header: 'Provider',
        cell: ({ row }) => <Badge variant="outline">{row.original.provider || '默认'}</Badge>,
      },
      {
        accessorKey: 'apiUrl',
        header: 'API URL',
        cell: ({ row }) => (
          <span className="block max-w-xs truncate font-mono text-xs text-ink-muted">
            {row.original.apiUrl || '系统默认'}
          </span>
        ),
      },
      {
        accessorKey: 'enabled',
        header: '状态',
        cell: ({ row }) => <StatusBadge status={row.original.enabled} />,
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original
          const toggleLabel = m.enabled === 1 ? '停用模型' : '启用模型'
          return (
            <div className="flex items-center gap-1">
              <Tooltip content="编辑模型">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`编辑模型 ${m.modelName}`}
                  className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                  onClick={() => openEdit(m)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Tooltip>
              {m.id ? (
                <>
                  <Tooltip content={toggleLabel}>
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${toggleLabel} ${m.modelName}`}
                        className={
                          m.enabled === 1
                            ? 'text-ink-muted hover:bg-warning-bg hover:text-warning focus-visible:bg-warning-bg focus-visible:text-warning'
                            : 'text-ink-muted hover:bg-success-bg hover:text-success focus-visible:bg-success-bg focus-visible:text-success'
                        }
                        disabled={togglePending}
                        onClick={() =>
                          toggleMutate({ id: m.id!, enabled: m.enabled === 1 ? 0 : 1 })
                        }
                      >
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </span>
                  </Tooltip>
                  <Tooltip content="删除模型">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`删除模型 ${m.modelName}`}
                      className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:bg-danger-bg focus-visible:text-danger"
                      onClick={() => setDeletingModel(m)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </Tooltip>
                </>
              ) : null}
            </div>
          )
        },
      },
    ],
    [openEdit, toggleMutate, togglePending],
  )

  return (
    <PageShell>
      <PageHeader
        title="模型管理"
        description="统一管理 LLM Provider 与加密落库的模型凭据"
        divided
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新增模型
          </Button>
        }
      />

      <PageToolbar
        left={
          <div className="relative w-64">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <Input
              size="sm"
              aria-label="搜索模型名称"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPage(1)
              }}
              placeholder="搜索模型名称…"
              className="pl-8"
            />
          </div>
        }
        right={
          query.data ? (
            <span className="text-xs tabular-nums text-ink-muted">
              共 {query.data.total.toLocaleString()} 个模型
            </span>
          ) : null
        }
      />

      <DataTable
        columns={columns}
        data={query.data?.records ?? []}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error ? getErrorMessage(query.error, '模型列表加载失败') : null}
        onRetry={() => void query.refetch()}
        emptyTitle={debouncedKeyword ? '未找到匹配模型' : '暂无已配置模型'}
        emptyDescription={
          debouncedKeyword ? '请尝试调整搜索关键词' : '点击右上角「新增模型」添加可用模型'
        }
        pagination={{
          page,
          size: 10,
          total: query.data?.total ?? 0,
          onPageChange: setPage,
        }}
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑模型' : '新增模型'}</DialogTitle>
            <DialogDescription>
              密钥将经服务端加密后存储，编辑时留空保持原密钥不变
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <InlineAlert variant="info">
              自定义 Provider 覆盖必须同时配置 API URL 与 API
              密钥，严禁与系统默认密钥混配；若沿用系统默认服务，请将两项均留空。
            </InlineAlert>

            <FormField label="模型标识" htmlFor="m-name" required error={formErrors.modelName}>
              <Input
                id="m-name"
                value={form.modelName}
                placeholder="请输入模型标识名称"
                invalid={Boolean(formErrors.modelName)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, modelName: e.target.value }))
                  if (formErrors.modelName) {
                    setFormErrors((prev) => ({ ...prev, modelName: undefined }))
                  }
                }}
                className="font-mono text-xs"
              />
            </FormField>

            <FormField label="Provider" htmlFor="m-provider" required error={formErrors.provider}>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {PROVIDER_PRESETS.map((preset) => {
                    const isSelected = activePresetKey === preset.key
                    return (
                      <Button
                        key={preset.key}
                        type="button"
                        size="xs"
                        variant={isSelected ? 'secondary' : 'outline'}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setForm((f) => ({
                            ...f,
                            provider: preset.key === 'custom' ? '' : preset.key,
                          }))
                          if (formErrors.provider) {
                            setFormErrors((prev) => ({ ...prev, provider: undefined }))
                          }
                        }}
                      >
                        {preset.label}
                      </Button>
                    )
                  })}
                </div>
                <Input
                  id="m-provider"
                  value={form.provider}
                  placeholder="请输入 Provider 标识"
                  invalid={Boolean(formErrors.provider)}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, provider: e.target.value }))
                    if (formErrors.provider) {
                      setFormErrors((prev) => ({ ...prev, provider: undefined }))
                    }
                  }}
                  className="font-mono text-xs"
                />
              </div>
            </FormField>

            <FormField
              label="API URL（可选）"
              htmlFor="m-base"
              hint="填写自定义地址时需同步提供 API 密钥"
              error={formErrors.apiUrl}
            >
              <Input
                id="m-base"
                value={form.apiUrl}
                invalid={Boolean(formErrors.apiUrl)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, apiUrl: e.target.value }))
                  if (formErrors.apiUrl) setFormErrors((prev) => ({ ...prev, apiUrl: undefined }))
                }}
                placeholder="https://api.openai.com/v1"
                className="font-mono text-xs"
              />
            </FormField>

            <FormField
              label={editing ? 'API 密钥（留空保持不变）' : 'API 密钥（可选）'}
              htmlFor="m-key"
              error={formErrors.apiKey}
            >
              <Input
                id="m-key"
                type="password"
                autoComplete="new-password"
                value={form.apiKey}
                invalid={Boolean(formErrors.apiKey)}
                placeholder={editing ? '留空表示不修改现有密钥' : '与自定义 API URL 成对填写'}
                onChange={(e) => {
                  setForm((f) => ({ ...f, apiKey: e.target.value }))
                  if (formErrors.apiKey) setFormErrors((prev) => ({ ...prev, apiKey: undefined }))
                }}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button loading={saveMutation.isPending} onClick={handleSave}>
              {saveMutation.isPending ? '保存中…' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingModel)}
        onOpenChange={(open) => {
          if (!open) setDeletingModel(null)
        }}
        title="确认删除模型"
        description={
          deletingModel
            ? `确认删除模型「${deletingModel.modelName}」？已绑定该模型的会话或 Agent 将无法继续调用。`
            : undefined
        }
        confirmText="删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingModel?.id) deleteMutation.mutate(deletingModel.id)
        }}
      />
    </PageShell>
  )
}
