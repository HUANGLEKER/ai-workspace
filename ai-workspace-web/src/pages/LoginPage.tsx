import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Eye, EyeOff, Monitor, Moon, Sun } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { login } from '@/api/auth'
import { SlideCaptcha } from '@/components/SlideCaptcha'
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  FormField,
  InlineAlert,
  Input,
  Tooltip,
} from '@/components/ui'
import { BrandMark } from '@/layout/BrandMark'
import { useAuthStore } from '@/stores/auth'
import { type ThemePreference, useThemeStore } from '@/stores/theme'
import { getErrorMessage } from '@/utils/format'

const loginSchema = z.object({
  username: z.string().trim().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
})

type LoginFormValues = z.infer<typeof loginSchema>

const THEME_LABELS: Record<ThemePreference, string> = {
  light: '亮色主题',
  dark: '暗色主题',
  system: '跟随系统',
}

export function LoginPage() {
  const navigate = useNavigate()
  const search = useSearch({ from: '/login' })
  const setToken = useAuthStore((s) => s.setToken)
  const fetchUserInfo = useAuthStore((s) => s.fetchUserInfo)
  const preference = useThemeStore((s) => s.preference)
  const cycleTheme = useThemeStore((s) => s.cycle)

  const [errorMsg, setErrorMsg] = useState('')
  const [captchaRound, setCaptchaRound] = useState(0)
  const [captchaToken, setCaptchaToken] = useState('')
  const [showPassword, setShowPassword] = useState(false)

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
    if (captchaRound > 0 && !captchaToken) {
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
      const rawMsg = err instanceof Error ? err.message : ''
      const msg = getErrorMessage(err, '登录失败，请检查账号和密码')
      // Gateway consumes the pass token before checking the password.
      if (captchaToken || /captcha|验证/i.test(rawMsg)) {
        setCaptchaRound((round) => round + 1)
        setCaptchaToken('')
      }
      setErrorMsg(msg)
    }
  }

  const themeLabel = THEME_LABELS[preference]
  const ThemeIcon = preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-canvas px-4 py-12">
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full opacity-55 dark:opacity-35"
      >
        <defs>
          <pattern
            id="login-architectural-grid"
            width="48"
            height="48"
            patternUnits="userSpaceOnUse"
          >
            <path d="M 48 0 L 0 0 0 48" fill="none" stroke="var(--c-line)" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#login-architectural-grid)" />
      </svg>

      <div className="fixed right-4 top-4 z-10">
        <Tooltip content={`切换主题（当前：${themeLabel}）`} side="bottom">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={`切换主题（当前：${themeLabel}）`}
            onClick={cycleTheme}
          >
            <ThemeIcon className="h-4 w-4" aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>

      <main className="relative z-10 w-full max-w-[400px] space-y-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <BrandMark size="lg" />
          <div className="space-y-1">
            <h1 className="text-lg font-semibold leading-6 tracking-tight text-ink">
              AI Workspace
            </h1>
            <p className="text-[13px] leading-5 text-ink-muted">
              企业级 AI 对话、知识库、Agent 与工作流平台
            </p>
          </div>
        </div>

        <Card className="w-full">
          <CardHeader className="border-b border-line px-5 py-3.5">
            <div className="text-sm font-semibold tracking-tight text-ink">账号登录</div>
            <CardDescription>使用平台账号进入你的专属工作空间</CardDescription>
          </CardHeader>

          <CardContent className="p-5">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
              {errorMsg ? <InlineAlert variant="danger">{errorMsg}</InlineAlert> : null}

              <FormField label="用户名" htmlFor="login-username" error={errors.username?.message}>
                <Input
                  id="login-username"
                  autoComplete="username"
                  placeholder="请输入用户名"
                  invalid={Boolean(errors.username)}
                  {...register('username')}
                />
              </FormField>

              <FormField label="密码" htmlFor="login-password" error={errors.password?.message}>
                <div className="relative">
                  <Input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="请输入密码"
                    className="pr-9"
                    invalid={Boolean(errors.password)}
                    {...register('password')}
                  />
                  <div className="absolute right-1 top-1/2 -translate-y-1/2">
                    <Tooltip content={showPassword ? '隐藏明文内容' : '切换明文显示'}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={showPassword ? '隐藏明文内容' : '切换明文显示'}
                        onClick={() => setShowPassword((prev) => !prev)}
                      >
                        {showPassword ? (
                          <EyeOff className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                        ) : (
                          <Eye className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                        )}
                      </Button>
                    </Tooltip>
                  </div>
                </div>
              </FormField>

              {captchaRound > 0 ? (
                <div className="flex justify-center pt-1">
                  <SlideCaptcha
                    key={captchaRound}
                    onVerified={handleCaptchaVerified}
                    onReset={handleCaptchaReset}
                  />
                </div>
              ) : null}

              <Button type="submit" className="w-full" loading={isSubmitting}>
                {isSubmitting ? '正在登录…' : '登录'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
