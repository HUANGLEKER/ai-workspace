import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoginPage } from '../LoginPage'
import { ProfilePage } from '../ProfilePage'

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  updateProfile: vi.fn(),
  updatePassword: vi.fn(),
  navigate: vi.fn(),
  setToken: vi.fn(),
  fetchUserInfo: vi.fn(),
  refreshUserInfo: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  userInfo: {
    id: 1,
    username: 'alice',
    nickname: 'Alice',
    email: 'alice@example.com',
    avatar: '',
    isAdmin: false,
    roles: ['USER'],
  },
}))

vi.mock('@/api/auth', () => ({
  login: mocks.login,
  updateProfile: mocks.updateProfile,
  updatePassword: mocks.updatePassword,
}))

vi.mock('@/api/request', () => ({
  default: { post: vi.fn() },
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => ({}),
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      userInfo: mocks.userInfo,
      setToken: mocks.setToken,
      fetchUserInfo: mocks.fetchUserInfo,
      refreshUserInfo: mocks.refreshUserInfo,
    }),
}))

vi.mock('@/stores/theme', () => ({
  useThemeStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      preference: 'light',
      cycle: vi.fn(),
    }),
}))

vi.mock('@/components/SlideCaptcha', () => ({
  SlideCaptcha: () => <div data-testid="slide-captcha" />,
}))

vi.mock('@/components/ui', async () => {
  const actual = await vi.importActual<typeof import('@/components/ui')>('@/components/ui')
  return {
    ...actual,
    toast: {
      success: mocks.toastSuccess,
      error: mocks.toastError,
    },
  }
})

function renderProfile() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={client}>
      <ProfilePage />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mocks.login.mockReset()
  mocks.updateProfile.mockReset()
  mocks.updatePassword.mockReset()
  mocks.navigate.mockReset()
  mocks.setToken.mockReset()
  mocks.fetchUserInfo.mockReset()
  mocks.refreshUserInfo.mockReset()
  mocks.toastSuccess.mockReset()
  mocks.toastError.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('Zod 4 表单校验回归', () => {
  it('LoginPage 拦截空值与纯空格用户名，显示中文提示', async () => {
    render(<LoginPage />)
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByText('请输入用户名')).toBeInTheDocument()
    expect(screen.getByText('请输入密码')).toBeInTheDocument()
    expect(mocks.login).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByText('请输入用户名')).toBeInTheDocument()
    expect(mocks.login).not.toHaveBeenCalled()
  })

  it('LoginPage 正确 trim 用户名并回填服务端错误', async () => {
    mocks.login.mockRejectedValueOnce(new Error('用户名或密码错误'))
    render(<LoginPage />)

    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: '  admin  ' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret123' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => {
      expect(mocks.login).toHaveBeenCalledWith({ username: 'admin', password: 'secret123' })
    })
    expect(await screen.findByText('用户名或密码错误')).toBeInTheDocument()
  })

  it('ProfilePage 基本资料支持空邮箱与 trim，拒绝非法邮箱并回填服务端错误', async () => {
    renderProfile()

    const nicknameInput = screen.getByLabelText(/昵称/)
    const emailInput = screen.getByLabelText('邮箱')

    fireEvent.change(nicknameInput, { target: { value: '   ' } })
    fireEvent.change(emailInput, { target: { value: 'bad-email' } })
    fireEvent.click(screen.getByRole('button', { name: '保存资料' }))

    expect(await screen.findByText('请输入昵称')).toBeInTheDocument()
    expect(screen.getByText('邮箱格式不正确')).toBeInTheDocument()
    expect(mocks.updateProfile).not.toHaveBeenCalled()

    mocks.updateProfile.mockResolvedValueOnce(undefined)
    fireEvent.change(nicknameInput, { target: { value: '  新昵称  ' } })
    fireEvent.change(emailInput, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存资料' }))

    await waitFor(() => {
      expect(mocks.updateProfile).toHaveBeenCalledWith(
        { nickname: '新昵称', email: '' },
        expect.anything(),
      )
    })

    mocks.updateProfile.mockRejectedValueOnce(new Error('邮箱已被占用'))
    fireEvent.change(emailInput, { target: { value: '  bob@example.com  ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存资料' }))

    await waitFor(() => {
      expect(mocks.updateProfile).toHaveBeenCalledWith(
        { nickname: '新昵称', email: 'bob@example.com' },
        expect.anything(),
      )
    })
    expect(await screen.findByText('邮箱已被占用')).toBeInTheDocument()
  })

  it('ProfilePage 修改密码校验长度、确认密码路径并回填服务端错误', async () => {
    renderProfile()

    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
    expect(await screen.findByText('请输入当前密码')).toBeInTheDocument()
    expect(screen.getByText('新密码至少 6 位')).toBeInTheDocument()
    expect(screen.getByText('请确认新密码')).toBeInTheDocument()

    const oldPwd = screen.getByLabelText(/当前密码/)
    const newPwd = screen.getByLabelText(/^新密码/)
    const confirmPwd = screen.getByLabelText(/确认新密码/)

    fireEvent.change(oldPwd, { target: { value: 'oldpass' } })
    fireEvent.change(newPwd, { target: { value: '12345' } })
    fireEvent.change(confirmPwd, { target: { value: '12345' } })
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
    expect(await screen.findByText('新密码至少 6 位')).toBeInTheDocument()
    expect(mocks.updatePassword).not.toHaveBeenCalled()

    fireEvent.change(newPwd, { target: { value: 'newpass123' } })
    fireEvent.change(confirmPwd, { target: { value: 'mismatch123' } })
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
    expect(await screen.findByText('两次输入的新密码不一致')).toBeInTheDocument()
    expect(mocks.updatePassword).not.toHaveBeenCalled()

    mocks.updatePassword.mockRejectedValueOnce(new Error('当前密码不正确'))
    fireEvent.change(confirmPwd, { target: { value: 'newpass123' } })
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))

    await waitFor(() => {
      expect(mocks.updatePassword).toHaveBeenCalledWith({
        oldPassword: 'oldpass',
        newPassword: 'newpass123',
      })
    })
    expect(await screen.findByText('当前密码不正确')).toBeInTheDocument()
  })
})
