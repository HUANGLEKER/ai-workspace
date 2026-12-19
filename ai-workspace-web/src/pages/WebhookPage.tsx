import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Check, Copy, Plus, Search, Trash2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import {
  addWebhookEndpoint,
  deleteWebhookEndpoint,
  getWebhookEvents,
  listWebhookEndpoints,
  type WebhookEndpoint,
  type WebhookEvent,
} from '@/api/webhook'
import { listWorkflows } from '@/api/workflow'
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
  Select,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { formatTime, getErrorMessage } from '@/utils/format'

export function WebhookPage() {
  const qc = useQueryClient()
  const [activeTab, setActiveTab] = useState<'endpoints' | 'events'>('endpoints')
  const [eventPage, setEventPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [deletingEndpoint, setDeletingEndpoint] = useState<WebhookEndpoint | null>(null)
  const [copiedId, setCopiedId] = useState<number | string | null>(null)
  const [formErrors, setFormErrors] = useState<{
    name?: string
    path?: string
    targetId?: string
    secret?: string
  }>({})
  const [form, setForm] = useState({
    name: '',
    path: '',
    eventType: 'workflow.trigger',
    targetType: 'workflow',
    targetId: '',
    secret: '',
  })

  const endpointsQuery = useQuery({
    queryKey: ['webhooks', 'endpoints'],
    queryFn: listWebhookEndpoints,
  })
  const eventsQuery = useQuery({
    queryKey: ['webhooks', 'events', eventPage],
    queryFn: () => getWebhookEvents({ page: eventPage, size: 10 }),
    enabled: activeTab === 'events',
  })
  const workflowsQuery = useQuery({
    queryKey: ['workflows', 'list'],
    queryFn: listWorkflows,
  })

  const workflowMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const wf of workflowsQuery.data ?? []) {
      if (wf.id !== undefined) map.set(wf.id, wf.name)
    }
    return map
  }, [workflowsQuery.data])

  const filteredEndpoints = useMemo(() => {
    const list = endpointsQuery.data ?? []
    const kw = debouncedKeyword.trim().toLowerCase()
    if (!kw) return list
    return list.filter(
      (ep) =>
        ep.name.toLowerCase().includes(kw) ||
        ep.path.toLowerCase().includes(kw) ||
        ep.eventType.toLowerCase().includes(kw),
    )
  }, [endpointsQuery.data, debouncedKeyword])

  const createMutation = useMutation({
    mutationFn: () =>
      addWebhookEndpoint({
        name: form.name.trim(),
        path: form.path.trim(),
        eventType: form.eventType.trim() || 'workflow.trigger',
        targetType: form.targetType,
        targetId: Number(form.targetId),
        secret: form.secret,
      }),
    onSuccess: () => {
      setDialogOpen(false)
      setFormErrors({})
      setForm({
        name: '',
        path: '',
        eventType: 'workflow.trigger',
        targetType: 'workflow',
        targetId: '',
        secret: '',
      })
      toast.success('Webhook 端点已创建（Secret 仅在创建时提交，列表不回显）')
      void qc.invalidateQueries({ queryKey: ['webhooks', 'endpoints'] })
    },
    onError: (err) => toast.error(getErrorMessage(err, '创建失败')),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteWebhookEndpoint,
    onSuccess: () => {
      setDeletingEndpoint(null)
      toast.success('端点已删除')
      void qc.invalidateQueries({ queryKey: ['webhooks', 'endpoints'] })
    },
    onError: (err) => toast.error(getErrorMessage(err, '删除失败')),
  })

  const handleCopyTriggerUrl = useCallback(async (ep: WebhookEndpoint) => {
    const triggerPath = `/api/webhook/trigger/${ep.path}`
    const fullUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${triggerPath}`
        : triggerPath
    try {
      await navigator.clipboard.writeText(fullUrl)
      const key = ep.id ?? ep.path
      setCopiedId(key)
      toast.success('已复制触发地址')
      setTimeout(() => {
        setCopiedId((curr) => (curr === key ? null : curr))
      }, 1500)
    } catch {
      toast.error('复制失败，请手动复制路径')
    }
  }, [])

  function openCreateDialog() {
    const firstWorkflowId = workflowsQuery.data?.[0]?.id
    setFormErrors({})
    setForm({
      name: '',
      path: '',
      eventType: 'workflow.trigger',
      targetType: 'workflow',
      targetId: firstWorkflowId !== undefined ? String(firstWorkflowId) : '',
      secret: '',
    })
    setDialogOpen(true)
  }

  function handleCreateSubmit() {
    const nextErrors: { name?: string; path?: string; targetId?: string; secret?: string } = {}
    if (!form.name.trim()) nextErrors.name = '请输入端点名称'
    if (!form.path.trim()) nextErrors.path = '请输入路径标识'
    if (!form.targetId || Number.isNaN(Number(form.targetId)) || Number(form.targetId) <= 0) {
      nextErrors.targetId = '请选择或填写有效的目标工作流'
    }
    if (!form.secret.trim()) nextErrors.secret = '请输入签名 Secret'
    setFormErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    createMutation.mutate()
  }

  const endpointColumns = useMemo<ColumnDef<WebhookEndpoint>[]>(
    () => [
      {
        accessorKey: 'name',
        header: '名称',
        cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span>,
      },
      {
        accessorKey: 'path',
        header: '触发路径',
        cell: ({ row }) => {
          const ep = row.original
          const key = ep.id ?? ep.path
          const isCopied = copiedId === key
          return (
            <div className="flex items-center gap-1.5">
              <code className="max-w-xs truncate rounded-[var(--radius-sm)] bg-surface-subtle px-1.5 py-0.5 font-mono text-xs text-ink-secondary">
                /api/webhook/trigger/{ep.path}
              </code>
              <Tooltip content={isCopied ? '已复制' : '复制完整触发地址'}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`复制触发地址 ${ep.name}`}
                  className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                  onClick={() => void handleCopyTriggerUrl(ep)}
                >
                  {isCopied ? (
                    <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </Button>
              </Tooltip>
            </div>
          )
        },
      },
      {
        accessorKey: 'eventType',
        header: '事件类型',
        cell: ({ row }) => (
          <Badge variant="outline" className="font-mono">
            {row.original.eventType}
          </Badge>
        ),
      },
      {
        accessorKey: 'targetId',
        header: '目标工作流',
        cell: ({ row }) => {
          const wfName = workflowMap.get(row.original.targetId)
          return (
            <span className="text-xs text-ink-secondary">
              {wfName ? (
                <>
                  <span className="font-medium text-ink">{wfName}</span>{' '}
                  <span className="font-mono tabular-nums text-ink-muted">
                    (#{row.original.targetId})
                  </span>
                </>
              ) : (
                <span className="font-mono tabular-nums">#{row.original.targetId}</span>
              )}
            </span>
          )
        },
      },
      {
        accessorKey: 'status',
        header: '状态',
        cell: ({ row }) => <StatusBadge status={row.original.status ?? 1} />,
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.id ? (
            <Tooltip content="删除端点">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`删除端点 ${row.original.name}`}
                className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:bg-danger-bg focus-visible:text-danger"
                onClick={() => setDeletingEndpoint(row.original)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </Tooltip>
          ) : null,
      },
    ],
    [copiedId, handleCopyTriggerUrl, workflowMap],
  )

  const eventColumns = useMemo<ColumnDef<WebhookEvent>[]>(
    () => [
      {
        accessorKey: 'id',
        header: '事件 ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums">{row.original.id}</span>
        ),
      },
      {
        accessorKey: 'eventType',
        header: '事件类型',
        cell: ({ row }) => (
          <Badge variant="outline" className="font-mono">
            {row.original.eventType}
          </Badge>
        ),
      },
      {
        accessorKey: 'status',
        header: '状态',
        cell: ({ row }) => {
          const status = row.original.status
          return (
            <StatusBadge
              status={status}
              variant={status === 'RECEIVED' ? 'info' : undefined}
              label={status === 'RECEIVED' ? '已接收' : undefined}
            />
          )
        },
      },
      {
        accessorKey: 'runId',
        header: 'Run ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums text-ink-secondary">
            {row.original.runId ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'createTime',
        header: '时间',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-xs text-ink-muted">
            {formatTime(row.original.createTime)}
          </span>
        ),
      },
    ],
    [],
  )

  const workflows = workflowsQuery.data ?? []

  return (
    <PageShell>
      <PageHeader
        title="Webhook"
        description="签名校验的外部事件触发端点与投递日志"
        divided
        actions={
          <Button onClick={openCreateDialog}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新建端点
          </Button>
        }
      />

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'endpoints' | 'events')}>
        <TabsList variant="underline">
          <TabsTrigger value="endpoints">端点列表</TabsTrigger>
          <TabsTrigger value="events">事件日志</TabsTrigger>
        </TabsList>

        <TabsContent value="endpoints" className="space-y-3">
          <PageToolbar
            left={
              <div className="relative w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                  aria-hidden="true"
                />
                <Input
                  size="sm"
                  aria-label="搜索 Webhook 端点"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="按名称、路径或事件类型搜索…"
                  className="pl-8"
                />
              </div>
            }
            right={
              <span className="text-xs tabular-nums text-ink-muted">
                共 {filteredEndpoints.length.toLocaleString()} 个端点
              </span>
            }
          />

          <DataTable
            columns={endpointColumns}
            data={filteredEndpoints}
            isLoading={endpointsQuery.isLoading}
            isError={endpointsQuery.isError}
            error={
              endpointsQuery.error
                ? getErrorMessage(endpointsQuery.error, '端点列表加载失败')
                : null
            }
            onRetry={() => void endpointsQuery.refetch()}
            emptyTitle={debouncedKeyword ? '未找到匹配端点' : '暂无 Webhook 端点'}
            emptyDescription={
              debouncedKeyword
                ? '请尝试调整搜索关键词'
                : '点击右上角「新建端点」配置签名校验触发入口'
            }
          />
        </TabsContent>

        <TabsContent value="events">
          <DataTable
            columns={eventColumns}
            data={eventsQuery.data?.records ?? []}
            isLoading={eventsQuery.isLoading}
            isError={eventsQuery.isError}
            error={
              eventsQuery.error ? getErrorMessage(eventsQuery.error, '事件日志加载失败') : null
            }
            onRetry={() => void eventsQuery.refetch()}
            emptyTitle="暂无投递日志"
            emptyDescription="外部系统触发端点后，事件投递记录与关联运行 ID 将显示在此处"
            pagination={{
              page: eventPage,
              size: 10,
              total: eventsQuery.data?.total ?? 0,
              onPageChange: setEventPage,
            }}
          />
        </TabsContent>
      </Tabs>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>新建 Webhook 端点</DialogTitle>
            <DialogDescription>
              创建后可通过触发路径接收签名校验的外部事件并自动启动工作流
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5">
            <InlineAlert variant="info">
              签名 Secret 仅在创建时提交并加密保存，列表与常规详情接口不会回显密钥内容，请妥善保管。
            </InlineAlert>

            <FormField label="名称" htmlFor="wh-name" required error={formErrors.name}>
              <Input
                id="wh-name"
                value={form.name}
                placeholder="例如：代码推送触发器"
                invalid={Boolean(formErrors.name)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, name: e.target.value }))
                  if (formErrors.name) setFormErrors((prev) => ({ ...prev, name: undefined }))
                }}
              />
            </FormField>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField
                label="路径标识"
                htmlFor="wh-path"
                required
                hint="将拼接至触发路径末尾"
                error={formErrors.path}
              >
                <Input
                  id="wh-path"
                  value={form.path}
                  invalid={Boolean(formErrors.path)}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, path: e.target.value }))
                    if (formErrors.path) setFormErrors((prev) => ({ ...prev, path: undefined }))
                  }}
                  placeholder="github-push"
                  className="font-mono text-xs"
                />
              </FormField>

              <FormField
                label="目标工作流"
                htmlFor="wh-target"
                required
                error={formErrors.targetId}
              >
                {workflows.length > 0 ? (
                  <Select
                    id="wh-target"
                    value={form.targetId}
                    invalid={Boolean(formErrors.targetId)}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, targetId: e.target.value }))
                      if (formErrors.targetId) {
                        setFormErrors((prev) => ({ ...prev, targetId: undefined }))
                      }
                    }}
                  >
                    <option value="">请选择工作流</option>
                    {workflows
                      .filter((wf): wf is typeof wf & { id: number } => wf.id !== undefined)
                      .map((wf) => (
                        <option key={wf.id} value={String(wf.id)}>
                          {wf.name} (#{wf.id})
                        </option>
                      ))}
                  </Select>
                ) : (
                  <Input
                    id="wh-target"
                    type="number"
                    placeholder="请输入工作流 ID"
                    invalid={Boolean(formErrors.targetId)}
                    value={form.targetId}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, targetId: e.target.value }))
                      if (formErrors.targetId) {
                        setFormErrors((prev) => ({ ...prev, targetId: undefined }))
                      }
                    }}
                  />
                )}
              </FormField>
            </div>

            <FormField label="事件类型" htmlFor="wh-event">
              <Input
                id="wh-event"
                value={form.eventType}
                onChange={(e) => setForm((f) => ({ ...f, eventType: e.target.value }))}
                className="font-mono text-xs"
              />
            </FormField>

            <FormField label="签名 Secret" htmlFor="wh-secret" required error={formErrors.secret}>
              <Input
                id="wh-secret"
                type="password"
                autoComplete="new-password"
                placeholder="请输入用于校验请求签名的密钥"
                invalid={Boolean(formErrors.secret)}
                value={form.secret}
                onChange={(e) => {
                  setForm((f) => ({ ...f, secret: e.target.value }))
                  if (formErrors.secret) setFormErrors((prev) => ({ ...prev, secret: undefined }))
                }}
              />
            </FormField>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button loading={createMutation.isPending} onClick={handleCreateSubmit}>
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingEndpoint)}
        onOpenChange={(open) => {
          if (!open) setDeletingEndpoint(null)
        }}
        title="确认删除 Webhook 端点"
        description={
          deletingEndpoint
            ? `删除端点「${deletingEndpoint.name}」后，外部请求将无法继续触发关联工作流。`
            : undefined
        }
        confirmText="删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingEndpoint?.id) deleteMutation.mutate(deletingEndpoint.id)
        }}
      />
    </PageShell>
  )
}
