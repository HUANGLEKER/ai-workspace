import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Pencil, Plus, Power, Search, Trash2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { addUser, deleteUser, pageUsers, toggleUserStatus, updateUser } from '@/api/system'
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
  StatusBadge,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import type { SysUser } from '@/types'
import { getErrorMessage } from '@/utils/format'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function SystemUserPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SysUser | null>(null)
  const [deletingUser, setDeletingUser] = useState<SysUser | null>(null)
  const [formErrors, setFormErrors] = useState<{
    username?: string
    email?: string
    password?: string
  }>({})
  const [form, setForm] = useState({ username: '', nickname: '', email: '', password: '' })

  const query = useQuery({
    queryKey: ['system', 'users', page, debouncedKeyword],
    queryFn: () => pageUsers({ page, size: 10, username: debouncedKeyword || undefined }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing?.id) {
        await updateUser({
          ...editing,
          nickname: form.nickname.trim(),
          email: form.email.trim(),
          ...(form.password ? { password: form.password } : {}),
        })
      } else {
        await addUser({
          username: form.username.trim(),
          nickname: form.nickname.trim(),
          email: form.email.trim(),
          password: form.password,
          status: 1,
        })
      }
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? '用户已更新' : '用户已创建')
      void qc.invalidateQueries({ queryKey: ['system', 'users'] })
    },
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: number }) => toggleUserStatus(id, status),
    onSuccess: () => {
      toast.success('状态已更新')
      void qc.invalidateQueries({ queryKey: ['system', 'users'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteUser,
    onSuccess: () => {
      setDeletingUser(null)
      toast.success('用户已删除')
      void qc.invalidateQueries({ queryKey: ['system', 'users'] })
    },
  })

  function openCreate() {
    setEditing(null)
    setFormErrors({})
    setForm({ username: '', nickname: '', email: '', password: '' })
    setDialogOpen(true)
  }

  const openEdit = useCallback((u: SysUser) => {
    setEditing(u)
    setFormErrors({})
    setForm({
      username: u.username,
      nickname: u.nickname || '',
      email: u.email || '',
      password: '',
    })
    setDialogOpen(true)
  }, [])

  function handleSave() {
    const nextErrors: { username?: string; email?: string; password?: string } = {}
    if (!editing && !form.username.trim()) {
      nextErrors.username = '请输入用户名'
    }
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) {
      nextErrors.email = '邮箱格式不正确'
    }
    if (!editing) {
      if (!form.password) nextErrors.password = '请输入初始密码'
      else if (form.password.length < 6) nextErrors.password = '初始密码至少 6 位'
    } else if (form.password && form.password.length < 6) {
      nextErrors.password = '新密码至少 6 位'
    }
    setFormErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    saveMutation.mutate()
  }

  const toggleMutate = toggleMutation.mutate
  const togglePending = toggleMutation.isPending

  const columns = useMemo<ColumnDef<SysUser>[]>(
    () => [
      {
        accessorKey: 'username',
        header: '用户名',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-ink">{row.original.username}</span>
        ),
      },
      {
        accessorKey: 'nickname',
        header: '昵称',
        cell: ({ row }) => row.original.nickname || '—',
      },
      {
        accessorKey: 'email',
        header: '邮箱',
        cell: ({ row }) => (
          <span className="text-xs text-ink-secondary">{row.original.email || '—'}</span>
        ),
      },
      {
        accessorKey: 'status',
        header: '状态',
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => {
          const u = row.original
          const nextStatus = u.status === 1 ? 0 : 1
          const toggleLabel = u.status === 1 ? '停用用户' : '启用用户'
          return (
            <div className="flex items-center gap-1">
              <Tooltip content="编辑用户">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`编辑用户 ${u.username}`}
                  className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                  onClick={() => openEdit(u)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Tooltip>
              {u.id ? (
                <>
                  <Tooltip content={toggleLabel}>
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${toggleLabel} ${u.username}`}
                        className={
                          u.status === 1
                            ? 'text-ink-muted hover:bg-warning-bg hover:text-warning focus-visible:bg-warning-bg focus-visible:text-warning'
                            : 'text-ink-muted hover:bg-success-bg hover:text-success focus-visible:bg-success-bg focus-visible:text-success'
                        }
                        disabled={togglePending}
                        onClick={() => toggleMutate({ id: u.id!, status: nextStatus })}
                      >
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </span>
                  </Tooltip>
                  <Tooltip content="删除用户">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`删除用户 ${u.username}`}
                      className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:bg-danger-bg focus-visible:text-danger"
                      onClick={() => setDeletingUser(u)}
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
        title="用户管理"
        description="管理员维护平台账号信息与启用状态"
        divided
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新建用户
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
              aria-label="按用户名搜索"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPage(1)
              }}
              placeholder="按用户名搜索…"
              className="pl-8"
            />
          </div>
        }
        right={
          query.data ? (
            <span className="text-xs tabular-nums text-ink-muted">
              共 {query.data.total.toLocaleString()} 位用户
            </span>
          ) : null
        }
      />

      <DataTable
        columns={columns}
        data={query.data?.records ?? []}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error ? getErrorMessage(query.error, '用户列表加载失败') : null}
        onRetry={() => void query.refetch()}
        emptyTitle={debouncedKeyword ? '未找到匹配用户' : '暂无用户数据'}
        emptyDescription={
          debouncedKeyword ? '请尝试调整搜索关键词' : '点击右上角「新建用户」添加账号'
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
            <DialogTitle>{editing ? '编辑用户' : '新建用户'}</DialogTitle>
            <DialogDescription>
              {editing ? '更新用户昵称、邮箱或重置登录密码' : '创建平台用户账号并设置初始登录密码'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <FormField
              label="用户名"
              htmlFor="sys-user-name"
              required={!editing}
              error={formErrors.username}
            >
              <Input
                id="sys-user-name"
                disabled={Boolean(editing)}
                value={form.username}
                placeholder="请输入登录用户名"
                invalid={Boolean(formErrors.username)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, username: e.target.value }))
                  if (formErrors.username)
                    setFormErrors((prev) => ({ ...prev, username: undefined }))
                }}
                className="font-mono text-xs"
              />
            </FormField>

            <FormField label="昵称" htmlFor="sys-user-nick">
              <Input
                id="sys-user-nick"
                value={form.nickname}
                placeholder="请输入显示昵称"
                onChange={(e) => setForm((f) => ({ ...f, nickname: e.target.value }))}
              />
            </FormField>

            <FormField label="邮箱" htmlFor="sys-user-email" error={formErrors.email}>
              <Input
                id="sys-user-email"
                type="email"
                value={form.email}
                placeholder="请输入邮箱地址"
                invalid={Boolean(formErrors.email)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, email: e.target.value }))
                  if (formErrors.email) setFormErrors((prev) => ({ ...prev, email: undefined }))
                }}
              />
            </FormField>

            <FormField
              label={editing ? '新密码（留空则不修改）' : '初始密码'}
              htmlFor="sys-user-pwd"
              required={!editing}
              hint="密码长度不少于 6 位"
              error={formErrors.password}
            >
              <Input
                id="sys-user-pwd"
                type="password"
                autoComplete="new-password"
                value={form.password}
                invalid={Boolean(formErrors.password)}
                onChange={(e) => {
                  setForm((f) => ({ ...f, password: e.target.value }))
                  if (formErrors.password)
                    setFormErrors((prev) => ({ ...prev, password: undefined }))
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
        open={Boolean(deletingUser)}
        onOpenChange={(open) => {
          if (!open) setDeletingUser(null)
        }}
        title="确认删除用户"
        description={
          deletingUser
            ? `确认删除用户「${deletingUser.username}」？删除后该账号将无法继续登录平台。`
            : undefined
        }
        confirmText="删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingUser?.id) deleteMutation.mutate(deletingUser.id)
        }}
      />
    </PageShell>
  )
}
