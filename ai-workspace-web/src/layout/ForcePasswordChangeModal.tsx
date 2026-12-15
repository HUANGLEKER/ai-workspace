import { updatePassword } from '@/api/auth'
import { Button, FormField, InlineAlert, Input, toast } from '@/components/ui'
import { useAuthStore } from '@/stores/auth'
import * as Dialog from '@radix-ui/react-dialog'
import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'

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
    <Dialog.Root open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--c-overlay)]" />
        <Dialog.Content
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-[var(--radius-dialog)] border border-line bg-surface-raised p-5 text-ink shadow-[var(--shadow-dialog)] focus:outline-none"
        >
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-warning/25 bg-warning-bg text-warning">
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <Dialog.Title className="text-sm font-semibold text-ink">
                首次登录安全提示
              </Dialog.Title>
              <Dialog.Description className="text-xs text-ink-muted">
                当前账号仍在使用默认密码，请先修改密码
              </Dialog.Description>
            </div>
          </div>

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
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
