import {
  type WebhookEndpoint,
  type WebhookEvent,
  addWebhookEndpoint,
  deleteWebhookEndpoint,
  getWebhookEvents,
  listWebhookEndpoints,
} from '@/api/webhook'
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function WebhookPage() {
  const qc = useQueryClient()
  const [eventPage, setEventPage] = useState(1)
  const [dialogOpen, setDialogOpen] = useState(false)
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
  })

  const createMutation = useMutation({
    mutationFn: () =>
      addWebhookEndpoint({
        name: form.name.trim(),
        path: form.path.trim(),
        eventType: form.eventType.trim(),
        targetType: form.targetType,
        targetId: Number(form.targetId),
        secret: form.secret,
      }),
    onSuccess: () => {
      setDialogOpen(false)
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
    onError: (err) => toast.error(err instanceof Error ? err.message : '创建失败'),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteWebhookEndpoint,
    onSuccess: () => {
      toast.success('端点已删除')
      void qc.invalidateQueries({ queryKey: ['webhooks', 'endpoints'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  })

  const endpointColumns: ColumnDef<WebhookEndpoint>[] = [
    { accessorKey: 'name', header: '名称' },
    {
      accessorKey: 'path',
      header: '触发路径',
      cell: ({ row }) => <code className="text-xs">/api/webhook/trigger/{row.original.path}</code>,
    },
    { accessorKey: 'eventType', header: '事件类型' },
    { accessorKey: 'targetId', header: '目标工作流 ID' },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) =>
        row.original.id ? (
          <Button
            variant="ghost"
            size="sm"
            className="text-danger hover:text-danger"
            onClick={() => {
              if (window.confirm(`确认删除端点「${row.original.name}」？`)) {
                deleteMutation.mutate(row.original.id!)
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        ) : null,
    },
  ]

  const eventColumns: ColumnDef<WebhookEvent>[] = [
    { accessorKey: 'id', header: '事件 ID' },
    { accessorKey: 'eventType', header: '事件类型' },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.status === 'SUCCESS'
              ? 'success'
              : row.original.status === 'FAILED'
                ? 'danger'
                : 'secondary'
          }
        >
          {row.original.status}
        </Badge>
      ),
    },
    { accessorKey: 'runId', header: 'Run ID', cell: ({ row }) => row.original.runId ?? '—' },
    { accessorKey: 'createTime', header: '时间' },
  ]

  return (
    <PageShell>
      <PageHeader
        title="Webhook"
        description="签名校验的外部事件触发端点与投递日志"
        actions={
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4" />
            新建端点
          </Button>
        }
      />

      <Tabs defaultValue="endpoints">
        <TabsList>
          <TabsTrigger value="endpoints">端点列表</TabsTrigger>
          <TabsTrigger value="events">事件日志</TabsTrigger>
        </TabsList>

        <TabsContent value="endpoints">
          <DataTable
            columns={endpointColumns}
            data={endpointsQuery.data ?? []}
            isLoading={endpointsQuery.isLoading}
          />
        </TabsContent>

        <TabsContent value="events">
          <DataTable
            columns={eventColumns}
            data={eventsQuery.data?.records ?? []}
            isLoading={eventsQuery.isLoading}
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
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建 Webhook 端点</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="wh-name" className="text-xs font-medium text-ink">
                名称
              </label>
              <Input
                id="wh-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="wh-path" className="text-xs font-medium text-ink">
                  路径标识
                </label>
                <Input
                  id="wh-path"
                  value={form.path}
                  onChange={(e) => setForm((f) => ({ ...f, path: e.target.value }))}
                  placeholder="github-push"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-target" className="text-xs font-medium text-ink">
                  目标 Workflow ID
                </label>
                <Input
                  id="wh-target"
                  type="number"
                  value={form.targetId}
                  onChange={(e) => setForm((f) => ({ ...f, targetId: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="wh-event" className="text-xs font-medium text-ink">
                事件类型
              </label>
              <Input
                id="wh-event"
                value={form.eventType}
                onChange={(e) => setForm((f) => ({ ...f, eventType: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="wh-secret" className="text-xs font-medium text-ink">
                签名 Secret
              </label>
              <Input
                id="wh-secret"
                type="password"
                value={form.secret}
                onChange={(e) => setForm((f) => ({ ...f, secret: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={createMutation.isPending} onClick={() => createMutation.mutate()}>
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
