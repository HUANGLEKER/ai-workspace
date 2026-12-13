import { addUser, deleteUser, pageUsers, toggleUserStatus, updateUser } from '@/api/system'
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
import type { SysUser } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus, Power, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function SystemUserPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SysUser | null>(null)
  const [form, setForm] = useState({ username: '', nickname: '', email: '', password: '' })

  const query = useQuery({
    queryKey: ['system', 'users', page, keyword],
    queryFn: () => pageUsers({ page, size: 10, username: keyword || undefined }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing?.id) {
        await updateUser({
          ...editing,
          nickname: form.nickname,
          email: form.email,
          ...(form.password ? { password: form.password } : {}),
        })
      } else {
        await addUser({
          username: form.username,
          nickname: form.nickname,
          email: form.email,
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
      toast.success('用户已删除')
      void qc.invalidateQueries({ queryKey: ['system', 'users'] })
    },
  })

  function openCreate() {
    setEditing(null)
    setForm({ username: '', nickname: '', email: '', password: '' })
    setDialogOpen(true)
  }

  function openEdit(u: SysUser) {
    setEditing(u)
    setForm({
      username: u.username,
      nickname: u.nickname || '',
      email: u.email || '',
      password: '',
    })
    setDialogOpen(true)
  }

  const columns: ColumnDef<SysUser>[] = [
    { accessorKey: 'username', header: '用户名' },
    { accessorKey: 'nickname', header: '昵称', cell: ({ row }) => row.original.nickname || '—' },
    { accessorKey: 'email', header: '邮箱', cell: ({ row }) => row.original.email || '—' },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => (
        <Badge variant={row.original.status === 1 ? 'success' : 'secondary'}>
          {row.original.status === 1 ? '启用' : '禁用'}
        </Badge>
      ),
    },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => {
        const u = row.original
        return (
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => openEdit(u)}>
              编辑
            </Button>
            {u.id ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    toggleMutation.mutate({ id: u.id!, status: u.status === 1 ? 0 : 1 })
                  }
                >
                  <Power className="h-3.5 w-3.5" />
                  {u.status === 1 ? '禁用' : '启用'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger hover:text-danger"
                  onClick={() => {
                    if (window.confirm(`确认删除用户「${u.username}」？`)) {
                      deleteMutation.mutate(u.id!)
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
        title="用户管理"
        description="管理员维护平台账号与启用状态"
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            新建用户
          </Button>
        }
      />

      <div className="flex items-center gap-2">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <Input
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value)
              setPage(1)
            }}
            placeholder="按用户名搜索…"
            className="pl-9"
          />
        </div>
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
            <DialogTitle>{editing ? '编辑用户' : '新建用户'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="sys-user-name" className="text-xs font-medium text-ink">
                用户名
              </label>
              <Input
                id="sys-user-name"
                disabled={!!editing}
                value={form.username}
                onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="sys-user-nick" className="text-xs font-medium text-ink">
                昵称
              </label>
              <Input
                id="sys-user-nick"
                value={form.nickname}
                onChange={(e) => setForm((f) => ({ ...f, nickname: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="sys-user-email" className="text-xs font-medium text-ink">
                邮箱
              </label>
              <Input
                id="sys-user-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="sys-user-pwd" className="text-xs font-medium text-ink">
                {editing ? '新密码（留空则不修改）' : '初始密码'}
              </label>
              <Input
                id="sys-user-pwd"
                type="password"
                value={form.password}
                onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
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
