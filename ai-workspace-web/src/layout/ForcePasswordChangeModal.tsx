import { updatePassword } from '@/api/auth'
import { Button, Input, toast } from '@/components/ui'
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

  const open = !!userInfo?.mustChangePwd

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
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs" />
        <Dialog.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          className="fixed left-1/2 top-1/2 z-50 w-[min(92vw,440px)] -translate-x-1/2 -translate-y-1/2 rounded-[var(--radius-panel)] border border-line bg-surface p-6 text-ink shadow-[var(--shadow-float)] focus:outline-none"
        >
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-warning/15 text-warning">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <Dialog.Title className="text-base font-semibold">首次登录安全提示</Dialog.Title>
              <p className="text-xs text-ink-muted">当前账号仍在使用默认密码，请先修改密码</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {error ? (
              <div className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{error}</div>
            ) : null}
            <div className="space-y-1">
              <label htmlFor="force-pwd-old" className="text-xs font-medium">
                当前密码
              </label>
              <Input
                id="force-pwd-old"
                type="password"
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="force-pwd-new" className="text-xs font-medium">
                新密码（至少 6 位）
              </label>
              <Input
                id="force-pwd-new"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="force-pwd-confirm" className="text-xs font-medium">
                确认新密码
              </label>
              <Input
                id="force-pwd-confirm"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? '提交中…' : '确认修改密码'}
            </Button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
