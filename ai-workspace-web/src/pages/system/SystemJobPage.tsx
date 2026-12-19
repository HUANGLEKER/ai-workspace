import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Pencil, Play, Plus, Power, Trash2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import {
  addJob,
  changeJobStatus,
  cleanJobLogs,
  deleteJob,
  listHandlers,
  pageJobLogs,
  pageJobs,
  runJob,
  type SysJob,
  type SysJobLog,
  updateJob,
} from '@/api/job'
import {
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
  Select,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  toast,
} from '@/components/ui'
import { formatTime, getErrorMessage } from '@/utils/format'

const CRON_PRESETS = [
  { label: '每分钟', value: '0 * * * * *' },
  { label: '每小时', value: '0 0 * * * *' },
  { label: '每日零点', value: '0 0 0 * * *' },
  { label: '每周一', value: '0 0 0 * * 1' },
] as const

export function SystemJobPage() {
  const qc = useQueryClient()
  const [activeTab, setActiveTab] = useState<'jobs' | 'logs'>('jobs')
  const [page, setPage] = useState(1)
  const [logPage, setLogPage] = useState(1)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SysJob | null>(null)
  const [deletingJob, setDeletingJob] = useState<SysJob | null>(null)
  const [confirmCleanLogs, setConfirmCleanLogs] = useState(false)
  const [formErrors, setFormErrors] = useState<{
    jobName?: string
    invokeTarget?: string
    cronExpression?: string
  }>({})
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
    enabled: activeTab === 'logs',
  })
  const handlersQuery = useQuery({
    queryKey: ['system', 'job-handlers'],
    queryFn: listHandlers,
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: SysJob = {
        ...(editing ?? {}),
        jobName: form.jobName.trim(),
        invokeTarget: form.invokeTarget.trim(),
        cronExpression: form.cronExpression.trim(),
        remark: form.remark.trim(),
      }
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
      setDeletingJob(null)
      toast.success('任务已删除')
      void qc.invalidateQueries({ queryKey: ['system', 'jobs'] })
    },
  })

  const cleanLogsMutation = useMutation({
    mutationFn: cleanJobLogs,
    onSuccess: () => {
      setConfirmCleanLogs(false)
      toast.success('执行日志已清空')
      void qc.invalidateQueries({ queryKey: ['system', 'job-logs'] })
    },
  })

  function openCreate() {
    setEditing(null)
    setFormErrors({})
    setForm({
      jobName: '',
      invokeTarget: handlersQuery.data?.[0] ?? '',
      cronExpression: '0 0 * * * *',
      remark: '',
    })
    setDialogOpen(true)
  }

  const openEdit = useCallback((j: SysJob) => {
    setEditing(j)
    setFormErrors({})
    setForm({
      jobName: j.jobName,
      invokeTarget: j.invokeTarget,
      cronExpression: j.cronExpression,
      remark: j.remark || '',
    })
    setDialogOpen(true)
  }, [])

  function handleSave() {
    const nextErrors: typeof formErrors = {}
    if (!form.jobName.trim()) nextErrors.jobName = '请输入任务名称'
    if (!form.invokeTarget.trim()) nextErrors.invokeTarget = '请选择调用 Handler'
    if (!form.cronExpression.trim()) nextErrors.cronExpression = '请输入 6 段 Cron 表达式'
    setFormErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    saveMutation.mutate()
  }

  const runMutate = runMutation.mutate
  const runPending = runMutation.isPending
  const statusMutate = statusMutation.mutate
  const statusPending = statusMutation.isPending

  const jobColumns = useMemo<ColumnDef<SysJob>[]>(
    () => [
      {
        accessorKey: 'jobName',
        header: '任务名称',
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="font-medium text-ink">{row.original.jobName}</div>
            {row.original.remark ? (
              <div className="line-clamp-1 text-xs text-ink-muted">{row.original.remark}</div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: 'invokeTarget',
        header: 'Handler',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-secondary">{row.original.invokeTarget}</span>
        ),
      },
      {
        accessorKey: 'cronExpression',
        header: 'Cron 表达式',
        cell: ({ row }) => (
          <code className="whitespace-nowrap rounded-[var(--radius-sm)] bg-surface-subtle px-1.5 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
            {row.original.cronExpression}
          </code>
        ),
      },
      {
        accessorKey: 'status',
        header: '状态',
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.status === 0 ? 'RUNNING' : 'PAUSED'}
            variant={row.original.status === 0 ? 'success' : 'secondary'}
          />
        ),
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => {
          const j = row.original
          const toggleLabel = j.status === 0 ? '停用' : '启用'
          return (
            <div className="flex items-center gap-1">
              <Tooltip content="编辑任务">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`编辑任务 ${j.jobName}`}
                  className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                  onClick={() => openEdit(j)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Tooltip>
              {j.id ? (
                <>
                  <Tooltip content="立即执行">
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`立即执行 ${j.jobName}`}
                        className="text-ink-muted hover:bg-accent hover:text-primary-text focus-visible:bg-accent focus-visible:text-primary-text"
                        disabled={runPending}
                        onClick={() => runMutate(j.id!)}
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </span>
                  </Tooltip>
                  <Tooltip content={toggleLabel}>
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${toggleLabel} ${j.jobName}`}
                        className={
                          j.status === 0
                            ? 'text-ink-muted hover:bg-warning-bg hover:text-warning focus-visible:bg-warning-bg focus-visible:text-warning'
                            : 'text-ink-muted hover:bg-success-bg hover:text-success focus-visible:bg-success-bg focus-visible:text-success'
                        }
                        disabled={statusPending}
                        onClick={() => statusMutate({ id: j.id!, status: j.status === 0 ? 1 : 0 })}
                      >
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </span>
                  </Tooltip>
                  <Tooltip content="删除">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`删除任务 ${j.jobName}`}
                      className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:bg-danger-bg focus-visible:text-danger"
                      onClick={() => setDeletingJob(j)}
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
    [openEdit, runMutate, runPending, statusMutate, statusPending],
  )

  const logColumns = useMemo<ColumnDef<SysJobLog>[]>(
    () => [
      {
        accessorKey: 'jobName',
        header: '任务名称',
        cell: ({ row }) => <span className="font-medium text-ink">{row.original.jobName}</span>,
      },
      {
        accessorKey: 'invokeTarget',
        header: 'Handler',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-secondary">{row.original.invokeTarget}</span>
        ),
      },
      {
        accessorKey: 'status',
        header: '结果',
        cell: ({ row }) => (
          <StatusBadge status={row.original.status === 0 ? 'SUCCESS' : 'FAILED'} />
        ),
      },
      {
        accessorKey: 'costMs',
        header: '耗时(ms)',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-xs text-ink-secondary">
            {row.original.costMs !== undefined && row.original.costMs !== null
              ? row.original.costMs.toLocaleString()
              : '—'}
          </span>
        ),
      },
      {
        accessorKey: 'createTime',
        header: '执行时间',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-xs text-ink-muted">
            {formatTime(row.original.createTime)}
          </span>
        ),
      },
    ],
    [],
  )

  return (
    <PageShell>
      <PageHeader
        title="定时任务"
        description="基于 6 段 Cron 表达式的后台任务调度与执行日志"
        divided
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新建任务
          </Button>
        }
      />

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'jobs' | 'logs')}>
        <TabsList variant="underline">
          <TabsTrigger value="jobs">任务列表</TabsTrigger>
          <TabsTrigger value="logs">执行日志</TabsTrigger>
        </TabsList>

        <TabsContent value="jobs">
          <DataTable
            columns={jobColumns}
            data={jobsQuery.data?.records ?? []}
            isLoading={jobsQuery.isLoading}
            isError={jobsQuery.isError}
            error={jobsQuery.error ? getErrorMessage(jobsQuery.error, '定时任务加载失败') : null}
            onRetry={() => void jobsQuery.refetch()}
            emptyTitle="暂无定时任务"
            emptyDescription="点击右上角「新建任务」创建后台定时调度"
            pagination={{
              page,
              size: 10,
              total: jobsQuery.data?.total ?? 0,
              onPageChange: setPage,
            }}
          />
        </TabsContent>

        <TabsContent value="logs" className="space-y-3">
          <PageToolbar
            left={
              logsQuery.data ? (
                <span className="text-xs tabular-nums text-ink-muted">
                  共 {logsQuery.data.total.toLocaleString()} 条执行记录
                </span>
              ) : null
            }
            right={
              <Button
                variant="destructive-outline"
                size="sm"
                disabled={(logsQuery.data?.total ?? 0) === 0}
                onClick={() => setConfirmCleanLogs(true)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                清空日志
              </Button>
            }
          />
          <DataTable
            columns={logColumns}
            data={logsQuery.data?.records ?? []}
            isLoading={logsQuery.isLoading}
            isError={logsQuery.isError}
            error={logsQuery.error ? getErrorMessage(logsQuery.error, '执行日志加载失败') : null}
            onRetry={() => void logsQuery.refetch()}
            emptyTitle="暂无执行日志"
            emptyDescription="任务调度或手动触发执行后，日志记录将显示在此处"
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
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑定时任务' : '新建定时任务'}</DialogTitle>
            <DialogDescription>
              使用 6 段 Cron 表达式（秒 分 时 日 月 周）配置后台调度周期
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <FormField label="任务名称" htmlFor="job-name" required error={formErrors.jobName}>
              <Input
                id="job-name"
                value={form.jobName}
                placeholder="请输入任务名称"
                invalid={Boolean(formErrors.jobName)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, jobName: e.target.value }))
                  if (formErrors.jobName) setFormErrors((prev) => ({ ...prev, jobName: undefined }))
                }}
              />
            </FormField>

            <FormField
              label="调用 Handler"
              htmlFor="job-handler"
              required
              error={formErrors.invokeTarget}
            >
              <Select
                id="job-handler"
                value={form.invokeTarget}
                invalid={Boolean(formErrors.invokeTarget)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, invokeTarget: e.target.value }))
                  if (formErrors.invokeTarget) {
                    setFormErrors((prev) => ({ ...prev, invokeTarget: undefined }))
                  }
                }}
              >
                <option value="">请选择 Handler</option>
                {(handlersQuery.data ?? []).map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField
              label="Cron 表达式（秒 分 时 日 月 周）"
              htmlFor="job-cron"
              required
              error={formErrors.cronExpression}
            >
              <div className="space-y-2">
                <Input
                  id="job-cron"
                  value={form.cronExpression}
                  invalid={Boolean(formErrors.cronExpression)}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, cronExpression: e.target.value }))
                    if (formErrors.cronExpression) {
                      setFormErrors((prev) => ({ ...prev, cronExpression: undefined }))
                    }
                  }}
                  className="font-mono text-xs tabular-nums"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {CRON_PRESETS.map((preset) => {
                    const isSelected = form.cronExpression.trim() === preset.value
                    return (
                      <Button
                        key={preset.label}
                        type="button"
                        size="xs"
                        variant={isSelected ? 'secondary' : 'outline'}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setForm((f) => ({ ...f, cronExpression: preset.value }))
                          if (formErrors.cronExpression) {
                            setFormErrors((prev) => ({ ...prev, cronExpression: undefined }))
                          }
                        }}
                      >
                        {preset.label}
                      </Button>
                    )
                  })}
                </div>
              </div>
            </FormField>

            <FormField label="备注说明" htmlFor="job-remark">
              <Textarea
                id="job-remark"
                rows={3}
                value={form.remark}
                placeholder="可选，记录任务用途、负责人或调度注意事项"
                onChange={(e) => setForm((f) => ({ ...f, remark: e.target.value }))}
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
        open={Boolean(deletingJob)}
        onOpenChange={(open) => {
          if (!open) setDeletingJob(null)
        }}
        title="确认删除定时任务"
        description={
          deletingJob ? `确认删除定时任务「${deletingJob.jobName}」？此操作不可撤销。` : undefined
        }
        confirmText="删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingJob?.id) deleteMutation.mutate(deletingJob.id)
        }}
      />

      <ConfirmDialog
        open={confirmCleanLogs}
        onOpenChange={setConfirmCleanLogs}
        title="确认清空执行日志"
        description="清空后将永久移除所有历史定时任务执行记录，此操作不可撤销。"
        confirmText="清空日志"
        variant="destructive"
        loading={cleanLogsMutation.isPending}
        onConfirm={() => cleanLogsMutation.mutate()}
      />
    </PageShell>
  )
}
