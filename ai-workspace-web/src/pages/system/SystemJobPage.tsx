import {
  type SysJob,
  type SysJobLog,
  addJob,
  changeJobStatus,
  cleanJobLogs,
  deleteJob,
  listHandlers,
  pageJobLogs,
  pageJobs,
  runJob,
  updateJob,
} from '@/api/job'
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Play, Plus, Power, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function SystemJobPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [logPage, setLogPage] = useState(1)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SysJob | null>(null)
  const [form, setForm] = useState({
    jobName: '',
    invokeTarget: '',
    cronExpression: '0 0 * * * *',
    remark: '',
  })

  const jobsQuery = useQuery({
    queryKey: ['system', 'jobs', page],
    queryFn: () => pageJobs({ page, size: 10 }),
  })
  const logsQuery = useQuery({
    queryKey: ['system', 'job-logs', logPage],
    queryFn: () => pageJobLogs({ page: logPage, size: 10 }),
  })
  const handlersQuery = useQuery({
    queryKey: ['system', 'job-handlers'],
    queryFn: listHandlers,
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: SysJob = { ...(editing ?? {}), ...form }
      if (editing?.id) await updateJob(payload)
      else await addJob(payload)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? '任务已更新' : '任务已创建')
      void qc.invalidateQueries({ queryKey: ['system', 'jobs'] })
    },
  })

  const runMutation = useMutation({
    mutationFn: runJob,
    onSuccess: () => {
      toast.success('已触发立即执行')
      void qc.invalidateQueries({ queryKey: ['system', 'job-logs'] })
    },
  })

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: number }) => changeJobStatus(id, status),
    onSuccess: () => {
      toast.success('调度状态已切换')
      void qc.invalidateQueries({ queryKey: ['system', 'jobs'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteJob,
    onSuccess: () => {
      toast.success('任务已删除')
      void qc.invalidateQueries({ queryKey: ['system', 'jobs'] })
    },
  })

  const cleanLogsMutation = useMutation({
    mutationFn: cleanJobLogs,
    onSuccess: () => {
      toast.success('执行日志已清空')
      void qc.invalidateQueries({ queryKey: ['system', 'job-logs'] })
    },
  })

  const jobColumns: ColumnDef<SysJob>[] = [
    { accessorKey: 'jobName', header: '任务名称' },
    { accessorKey: 'invokeTarget', header: 'Handler' },
    { accessorKey: 'cronExpression', header: 'Cron 表达式' },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => (
        <Badge variant={row.original.status === 0 ? 'success' : 'secondary'}>
          {row.original.status === 0 ? '运行中' : '已暂停'}
        </Badge>
      ),
    },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => {
        const j = row.original
        return (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(j)
                setForm({
                  jobName: j.jobName,
                  invokeTarget: j.invokeTarget,
                  cronExpression: j.cronExpression,
                  remark: j.remark || '',
                })
                setDialogOpen(true)
              }}
            >
              编辑
            </Button>
            {j.id ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => runMutation.mutate(j.id!)}>
                  <Play className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    statusMutation.mutate({ id: j.id!, status: j.status === 0 ? 1 : 0 })
                  }
                >
                  <Power className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger hover:text-danger"
                  onClick={() => {
                    if (window.confirm(`确认删除定时任务「${j.jobName}」？`))
                      deleteMutation.mutate(j.id!)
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

  const logColumns: ColumnDef<SysJobLog>[] = [
    { accessorKey: 'jobName', header: '任务名称' },
    { accessorKey: 'invokeTarget', header: 'Handler' },
    {
      accessorKey: 'status',
      header: '结果',
      cell: ({ row }) => (
        <Badge variant={row.original.status === 0 ? 'success' : 'danger'}>
          {row.original.status === 0 ? '成功' : '失败'}
        </Badge>
      ),
    },
    { accessorKey: 'costMs', header: '耗时(ms)', cell: ({ row }) => row.original.costMs ?? '—' },
    { accessorKey: 'createTime', header: '执行时间' },
  ]

  return (
    <PageShell>
      <PageHeader
        title="定时任务"
        description="基于 6 段 Cron 表达式的后台任务调度与执行日志"
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setForm({
                jobName: '',
                invokeTarget: handlersQuery.data?.[0] ?? '',
                cronExpression: '0 0 * * * *',
                remark: '',
              })
              setDialogOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            新建任务
          </Button>
        }
      />

      <Tabs defaultValue="jobs">
        <TabsList>
          <TabsTrigger value="jobs">任务列表</TabsTrigger>
          <TabsTrigger value="logs">执行日志</TabsTrigger>
        </TabsList>

        <TabsContent value="jobs">
          <DataTable
            columns={jobColumns}
            data={jobsQuery.data?.records ?? []}
            isLoading={jobsQuery.isLoading}
            pagination={{
              page,
              size: 10,
              total: jobsQuery.data?.total ?? 0,
              onPageChange: setPage,
            }}
          />
        </TabsContent>

        <TabsContent value="logs" className="space-y-3">
          <div className="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (window.confirm('确认清空全部执行日志？')) cleanLogsMutation.mutate()
              }}
            >
              清空日志
            </Button>
          </div>
          <DataTable
            columns={logColumns}
            data={logsQuery.data?.records ?? []}
            isLoading={logsQuery.isLoading}
            pagination={{
              page: logPage,
              size: 10,
              total: logsQuery.data?.total ?? 0,
              onPageChange: setLogPage,
            }}
          />
        </TabsContent>
      </Tabs>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑定时任务' : '新建定时任务'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="job-name" className="text-xs font-medium text-ink">
                任务名称
              </label>
              <Input
                id="job-name"
                value={form.jobName}
                onChange={(e) => setForm((f) => ({ ...f, jobName: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="job-handler" className="text-xs font-medium text-ink">
                调用 Handler
              </label>
              <Select
                id="job-handler"
                value={form.invokeTarget}
                onChange={(e) => setForm((f) => ({ ...f, invokeTarget: e.target.value }))}
              >
                {(handlersQuery.data ?? []).map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <label htmlFor="job-cron" className="text-xs font-medium text-ink">
                Cron 表达式（秒 分 时 日 月 周）
              </label>
              <Input
                id="job-cron"
                value={form.cronExpression}
                onChange={(e) => setForm((f) => ({ ...f, cronExpression: e.target.value }))}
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
