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
import { localizeRequestError } from '@/locales/zh-CN'
import { useAuthStore } from '@/stores/auth'
import { type ThemePreference, useThemeStore } from '@/stores/theme'
import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Eye, EyeOff, Monitor, Moon, Sun } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'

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
  const [needCaptcha, setNeedCaptcha] = useState(false)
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
      const rawMsg = err instanceof Error ? err.message : '登录失败，请检查账号和密码'
      const msg = localizeRequestError(rawMsg)
      if (/captcha|验证/i.test(rawMsg)) {
        setNeedCaptcha(true)
        setCaptchaToken('')
      }
      setErrorMsg(msg)
    }
  }

  const themeLabel = THEME_LABELS[preference]
  const ThemeIcon = preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="fixed right-4 top-4">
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

      <Card className="w-full max-w-[400px]">
        <CardHeader className="space-y-2.5 pb-4 text-center">
          <div className="mx-auto">
            <BrandMark size="lg" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-semibold tracking-tight text-ink">登录 AI Workspace</h1>
            <CardDescription>企业级 AI 对话、知识库、Agent 与工作流平台</CardDescription>
          </div>
        </CardHeader>

        <CardContent>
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

            {needCaptcha ? (
              <div className="flex justify-center pt-1">
                <SlideCaptcha onVerified={handleCaptchaVerified} onReset={handleCaptchaReset} />
              </div>
            ) : null}

            <Button type="submit" className="w-full" loading={isSubmitting}>
              {isSubmitting ? '正在登录…' : '登录'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
