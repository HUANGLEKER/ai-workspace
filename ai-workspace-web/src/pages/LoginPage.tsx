import { login } from '@/api/auth'
import { SlideCaptcha } from '@/components/SlideCaptcha'
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from '@/components/ui'
import { useAuthStore } from '@/stores/auth'
import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Loader2, Sparkles } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'

const loginSchema = z.object({
  username: z.string().trim().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
})

type LoginFormValues = z.infer<typeof loginSchema>

export function LoginPage() {
  const navigate = useNavigate()
  const search = useSearch({ from: '/login' })
  const setToken = useAuthStore((s) => s.setToken)
  const fetchUserInfo = useAuthStore((s) => s.fetchUserInfo)
  const [errorMsg, setErrorMsg] = useState('')
  const [needCaptcha, setNeedCaptcha] = useState(false)
  const [captchaToken, setCaptchaToken] = useState('')

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: '', password: '' },
  })

  const handleCaptchaVerified = useCallback((token: string) => {
    setCaptchaToken(token)
    setErrorMsg('')
  }, [])

  const handleCaptchaReset = useCallback(() => {
    setCaptchaToken('')
  }, [])

  async function onSubmit(values: LoginFormValues) {
    setErrorMsg('')
    if (needCaptcha && !captchaToken) {
      setErrorMsg('请先完成滑块安全验证')
      return
    }
    try {
      const res = await login({
        ...values,
        ...(captchaToken ? { captchaToken } : {}),
      })
      setToken(res.token)
      await fetchUserInfo()
      const target = search.redirect?.startsWith('/') ? search.redirect : '/dashboard'
      void navigate({ to: target, replace: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : '登录失败，请检查账号和密码'
      if (/captcha|验证/i.test(msg)) {
        setNeedCaptcha(true)
        setCaptchaToken('')
      }
      setErrorMsg(msg)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-2 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-fg shadow-xs">
            <Sparkles className="h-6 w-6" />
          </div>
          <CardTitle className="text-xl">登录 AI Workspace</CardTitle>
          <CardDescription>企业级 AI 对话、知识库、Agent 与工作流平台</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {errorMsg ? (
              <div
                role="alert"
                className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger"
              >
                {errorMsg}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="login-username" className="text-sm font-medium text-ink">
                用户名
              </label>
              <Input
                id="login-username"
                autoComplete="username"
                placeholder="请输入用户名"
                {...register('username')}
              />
              {errors.username ? (
                <p className="text-xs text-danger">{errors.username.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="text-sm font-medium text-ink">
                密码
              </label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                placeholder="请输入密码"
                {...register('password')}
              />
              {errors.password ? (
                <p className="text-xs text-danger">{errors.password.message}</p>
              ) : null}
            </div>

            {needCaptcha ? (
              <SlideCaptcha onVerified={handleCaptchaVerified} onReset={handleCaptchaReset} />
            ) : null}

            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {isSubmitting ? '正在登录…' : '登录'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
