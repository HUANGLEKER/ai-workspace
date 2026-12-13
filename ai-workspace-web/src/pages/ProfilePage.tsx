import { updatePassword, updateProfile } from '@/api/auth'
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  PageHeader,
  PageShell,
  toast,
} from '@/components/ui'
import { useAuthStore } from '@/stores/auth'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { z } from 'zod'

const profileSchema = z.object({
  nickname: z.string().trim().min(1, '请输入昵称'),
  email: z.string().trim().email('邮箱格式不正确').or(z.literal('')),
})

const passwordSchema = z
  .object({
    oldPassword: z.string().min(1, '请输入当前密码'),
    newPassword: z.string().min(6, '新密码至少 6 位'),
    confirmPassword: z.string().min(1, '请确认新密码'),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: '两次输入的新密码不一致',
  })

export function ProfilePage() {
  const userInfo = useAuthStore((s) => s.userInfo)
  const refreshUserInfo = useAuthStore((s) => s.refreshUserInfo)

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
    onSuccess: () => {
      passwordForm.reset()
      toast.success('密码修改成功')
    },
  })

  return (
    <PageShell>
      <PageHeader title="个人信息" description="管理账号资料与登录密码" />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>基本资料</CardTitle>
            <CardDescription>用户名：{userInfo?.username ?? '—'}</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={profileForm.handleSubmit((values) => profileMutation.mutate(values))}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label htmlFor="profile-nickname" className="text-sm font-medium text-ink">
                  昵称
                </label>
                <Input id="profile-nickname" {...profileForm.register('nickname')} />
                {profileForm.formState.errors.nickname ? (
                  <p className="text-xs text-danger">
                    {profileForm.formState.errors.nickname.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="profile-email" className="text-sm font-medium text-ink">
                  邮箱
                </label>
                <Input id="profile-email" type="email" {...profileForm.register('email')} />
                {profileForm.formState.errors.email ? (
                  <p className="text-xs text-danger">
                    {profileForm.formState.errors.email.message}
                  </p>
                ) : null}
              </div>

              <Button type="submit" disabled={profileMutation.isPending}>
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
            >
              <div className="space-y-1.5">
                <label htmlFor="pwd-old" className="text-sm font-medium text-ink">
                  当前密码
                </label>
                <Input id="pwd-old" type="password" {...passwordForm.register('oldPassword')} />
                {passwordForm.formState.errors.oldPassword ? (
                  <p className="text-xs text-danger">
                    {passwordForm.formState.errors.oldPassword.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="pwd-new" className="text-sm font-medium text-ink">
                  新密码
                </label>
                <Input id="pwd-new" type="password" {...passwordForm.register('newPassword')} />
                {passwordForm.formState.errors.newPassword ? (
                  <p className="text-xs text-danger">
                    {passwordForm.formState.errors.newPassword.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="pwd-confirm" className="text-sm font-medium text-ink">
                  确认新密码
                </label>
                <Input
                  id="pwd-confirm"
                  type="password"
                  {...passwordForm.register('confirmPassword')}
                />
                {passwordForm.formState.errors.confirmPassword ? (
                  <p className="text-xs text-danger">
                    {passwordForm.formState.errors.confirmPassword.message}
                  </p>
                ) : null}
              </div>

              <Button type="submit" disabled={passwordMutation.isPending}>
                {passwordMutation.isPending ? '提交中…' : '更新密码'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  )
}
