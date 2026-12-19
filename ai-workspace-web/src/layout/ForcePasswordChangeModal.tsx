import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { updatePassword } from '@/api/auth'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  Input,
  toast,
} from '@/components/ui'
import { useAuthStore } from '@/stores/auth'

export function ForcePasswordChangeModal() {
  const userInfo = useAuthStore((s) => s.userInfo)
  const refreshUserInfo = useAuthStore((s) => s.refreshUserInfo)
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const open = Boolean(userInfo?.mustChangePwd)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (!oldPassword || newPassword.length < 6) {
      setError('请输入原密码，且新密码至少 6 位')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致')
      return
    }
    setSubmitting(true)
    try {
      await updatePassword({ oldPassword, newPassword })
      await refreshUserInfo()
      toast.success('密码已更新，安全检查通过')
      setOldPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改密码失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open}>
      <DialogContent
        size="sm"
        showClose={false}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader className="flex flex-row items-center gap-3 space-y-0 pr-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-warning/25 bg-warning-bg text-warning">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <DialogTitle>首次登录安全提示</DialogTitle>
            <DialogDescription>当前账号仍在使用默认密码，请先修改密码</DialogDescription>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {error ? <InlineAlert variant="danger">{error}</InlineAlert> : null}
          <FormField label="当前密码" htmlFor="force-pwd-old" required>
            <Input
              id="force-pwd-old"
              type="password"
              autoComplete="current-password"
              value={oldPassword}
              onChange={(e) => setOldPassword(e.target.value)}
            />
          </FormField>
          <FormField label="新密码（至少 6 位）" htmlFor="force-pwd-new" required>
            <Input
              id="force-pwd-new"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </FormField>
          <FormField label="确认新密码" htmlFor="force-pwd-confirm" required>
            <Input
              id="force-pwd-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </FormField>
          <Button type="submit" className="w-full" loading={submitting}>
            {submitting ? '提交中…' : '确认修改密码'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
