import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Mail, ShieldCheck, Upload, User } from 'lucide-react'
import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { updatePassword, updateProfile } from '@/api/auth'
import request from '@/api/request'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FormField,
  InlineAlert,
  Input,
  PageHeader,
  PageShell,
  toast,
} from '@/components/ui'
import { useAuthStore } from '@/stores/auth'
import { getErrorMessage } from '@/utils/format'

const profileSchema = z.object({
  nickname: z.string().trim().min(1, '请输入昵称'),
  email: z
    .string()
    .trim()
    .refine((val) => val === '' || z.email().safeParse(val).success, {
      error: '邮箱格式不正确',
    }),
})

const passwordSchema = z
  .object({
    oldPassword: z.string().min(1, '请输入当前密码'),
    newPassword: z.string().min(6, '新密码至少 6 位'),
    confirmPassword: z.string().min(1, '请确认新密码'),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    error: '两次输入的新密码不一致',
  })

function localizeRole(role: string): string {
  const normalized = role.replace(/^ROLE_/i, '').toUpperCase()
  if (normalized === 'ADMIN') return '管理员'
  if (normalized === 'USER') return '普通用户'
  return role
}

export function ProfilePage() {
  const userInfo = useAuthStore((s) => s.userInfo)
  const refreshUserInfo = useAuthStore((s) => s.refreshUserInfo)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [avatarError, setAvatarError] = useState('')
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null)
  const avatarImgFailed = Boolean(userInfo?.avatar && failedAvatarUrl === userInfo.avatar)

  const profileForm = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    values: {
      nickname: userInfo?.nickname ?? '',
      email: userInfo?.email ?? '',
    },
  })

  const passwordForm = useForm<z.infer<typeof passwordSchema>>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { oldPassword: '', newPassword: '', confirmPassword: '' },
  })

  const profileMutation = useMutation({
    mutationFn: updateProfile,
    onSuccess: async () => {
      await refreshUserInfo()
      toast.success('个人资料已更新')
    },
  })

  const passwordMutation = useMutation({
    mutationFn: ({ oldPassword, newPassword }: { oldPassword: string; newPassword: string }) =>
      updatePassword({ oldPassword, newPassword }),
    onSuccess: async () => {
      passwordForm.reset()
      await refreshUserInfo()
      toast.success('密码修改成功')
    },
  })

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setAvatarError('')
    setUploadingAvatar(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      await request.post('/auth/avatar', fd, { timeout: 60000 })
      setFailedAvatarUrl(null)
      await refreshUserInfo()
      toast.success('头像已更新')
    } catch (err) {
      setAvatarError(getErrorMessage(err, '头像上传失败'))
    } finally {
      setUploadingAvatar(false)
    }
  }

  const displayName = userInfo?.nickname || userInfo?.username || '用户'
  const avatarInitial = displayName.slice(0, 1).toUpperCase()
  const roles = userInfo?.roles?.length ? userInfo.roles : userInfo?.isAdmin ? ['ADMIN'] : ['USER']

  return (
    <PageShell width="reading">
      <PageHeader title="个人信息" description="管理账号头像、基本资料与登录密码" divided />

      <Card>
        <CardContent className="pt-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              {userInfo?.avatar && !avatarImgFailed ? (
                <img
                  src={userInfo.avatar}
                  alt="用户头像"
                  onError={() => setFailedAvatarUrl(userInfo.avatar ?? null)}
                  className="h-14 w-14 shrink-0 rounded-full border border-line object-cover"
                />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-line bg-accent text-lg font-semibold text-accent-fg">
                  {avatarInitial}
                </div>
              )}

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-base font-semibold text-ink">{displayName}</span>
                  {roles.map((role) => (
                    <Badge key={role} variant={userInfo?.isAdmin ? 'default' : 'secondary'}>
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      {localizeRole(role)}
                    </Badge>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                  <span className="inline-flex items-center gap-1 font-mono">
                    <User className="h-3.5 w-3.5" aria-hidden="true" />
                    {userInfo?.username ?? '—'}
                  </span>
                  {userInfo?.email ? (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                      {userInfo.email}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-start gap-1 sm:items-end">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={handleAvatarUpload}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={uploadingAvatar}
                onClick={() => avatarInputRef.current?.click()}
              >
                {uploadingAvatar ? null : <Upload className="h-3.5 w-3.5" aria-hidden="true" />}
                {uploadingAvatar ? '上传中…' : '更换头像'}
              </Button>
              <span className="text-xs text-ink-muted">支持 PNG / JPG / WebP</span>
            </div>
          </div>

          {avatarError ? (
            <InlineAlert variant="danger" className="mt-3">
              {avatarError}
            </InlineAlert>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>基本资料</CardTitle>
            <CardDescription>更新显示昵称与联系邮箱</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={profileForm.handleSubmit((values) => profileMutation.mutate(values))}
              className="space-y-4"
              noValidate
            >
              <FormField label="用户名" htmlFor="profile-username">
                <Input
                  id="profile-username"
                  value={userInfo?.username ?? ''}
                  disabled
                  className="font-mono"
                />
              </FormField>

              <FormField
                label="昵称"
                htmlFor="profile-nickname"
                required
                error={profileForm.formState.errors.nickname?.message}
              >
                <Input
                  id="profile-nickname"
                  placeholder="请输入昵称"
                  invalid={Boolean(profileForm.formState.errors.nickname)}
                  {...profileForm.register('nickname')}
                />
              </FormField>

              <FormField
                label="邮箱"
                htmlFor="profile-email"
                error={profileForm.formState.errors.email?.message}
              >
                <Input
                  id="profile-email"
                  type="email"
                  placeholder="请输入邮箱地址"
                  invalid={Boolean(profileForm.formState.errors.email)}
                  {...profileForm.register('email')}
                />
              </FormField>

              {profileMutation.isError ? (
                <InlineAlert variant="danger">
                  {getErrorMessage(profileMutation.error, '个人资料更新失败')}
                </InlineAlert>
              ) : null}

              <Button type="submit" loading={profileMutation.isPending}>
                {profileMutation.isPending ? '保存中…' : '保存资料'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>修改密码</CardTitle>
            <CardDescription>建议使用包含字母与数字的强密码</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={passwordForm.handleSubmit((values) =>
                passwordMutation.mutate({
                  oldPassword: values.oldPassword,
                  newPassword: values.newPassword,
                }),
              )}
              className="space-y-4"
              noValidate
            >
              <FormField
                label="当前密码"
                htmlFor="pwd-old"
                required
                error={passwordForm.formState.errors.oldPassword?.message}
              >
                <Input
                  id="pwd-old"
                  type="password"
                  autoComplete="current-password"
                  invalid={Boolean(passwordForm.formState.errors.oldPassword)}
                  {...passwordForm.register('oldPassword')}
                />
              </FormField>

              <FormField
                label="新密码"
                htmlFor="pwd-new"
                required
                hint="长度不少于 6 位"
                error={passwordForm.formState.errors.newPassword?.message}
              >
                <Input
                  id="pwd-new"
                  type="password"
                  autoComplete="new-password"
                  invalid={Boolean(passwordForm.formState.errors.newPassword)}
                  {...passwordForm.register('newPassword')}
                />
              </FormField>

              <FormField
                label="确认新密码"
                htmlFor="pwd-confirm"
                required
                error={passwordForm.formState.errors.confirmPassword?.message}
              >
                <Input
                  id="pwd-confirm"
                  type="password"
                  autoComplete="new-password"
                  invalid={Boolean(passwordForm.formState.errors.confirmPassword)}
                  {...passwordForm.register('confirmPassword')}
                />
              </FormField>

              {passwordMutation.isError ? (
                <InlineAlert variant="danger">
                  {getErrorMessage(passwordMutation.error, '密码修改失败')}
                </InlineAlert>
              ) : null}

              <Button type="submit" variant="secondary" loading={passwordMutation.isPending}>
                {passwordMutation.isPending ? '提交中…' : '更新密码'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  )
}
