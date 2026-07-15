import { createApp, defineComponent, h, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  updateProfile: vi.fn(),
  updatePassword: vi.fn(),
  logout: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  uploadProps: null as null | Record<string, unknown>,
  upload: null as null | ((event: 'success' | 'error', file: File, body?: unknown) => void)
}))

vi.mock('@/api/auth', () => ({
  updateProfile: mocks.updateProfile,
  updatePassword: mocks.updatePassword,
  logout: mocks.logout,
  getUserInfo: vi.fn()
}))

vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui')>()
  return {
    ...actual,
    toast: mocks.toast,
    AppUpload: defineComponent({
      props: ['action', 'accept', 'beforeUpload', 'disabled'],
      emits: ['success', 'error'],
      setup(props, { emit, slots }) {
        mocks.uploadProps = props
        mocks.upload = (event, file, body) => emit(event, file, body)
        return () => h('div', { 'data-upload': '', 'data-disabled': String(props.disabled) }, slots.default?.())
      }
    })
  }
})

import ProfilePage from '../index.vue'
import { useAuthStore } from '@/stores/auth'

const apps: Array<ReturnType<typeof createApp>> = []
const user = { userId: 7, username: 'alice', nickname: 'Alice', email: 'a@example.com', avatar: 'old.png', roles: ['ROLE_USER'], isAdmin: false }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function flush() { await Promise.resolve(); await Promise.resolve(); await nextTick() }
async function input(el: HTMLInputElement, value: string) { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); await nextTick() }
function button(host: ParentNode, text: string) { return [...host.querySelectorAll('button')].find(el => el.textContent?.includes(text)) as HTMLButtonElement }

async function mountPage(extra = {}) {
  const pinia = createPinia(); setActivePinia(pinia)
  const store = useAuthStore(); store.setUserInfo({ ...user, ...extra })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/profile', component: ProfilePage }, { path: '/login', component: { template: '<div>login</div>' } }] })
  await router.push('/profile'); await router.isReady()
  const host = document.createElement('div'); document.body.appendChild(host)
  const app = createApp(ProfilePage); app.use(pinia).use(router); app.mount(host); apps.push(app); await flush()
  return { host, store, router }
}

beforeEach(() => {
  vi.clearAllMocks(); mocks.upload = null; mocks.uploadProps = null
  mocks.updateProfile.mockResolvedValue(undefined); mocks.updatePassword.mockResolvedValue(undefined); mocks.logout.mockResolvedValue(undefined)
})
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = '' })

describe('profile page', () => {
  it('uses the workspace shell and keeps account status fully visible', async () => {
    const { host } = await mountPage({ mustChangePwd: true })
    expect(host.querySelector('section')).not.toBeNull()
    expect(host.textContent).toContain('个人设置')
    expect(host.textContent).toContain('账号状态')
    expect(host.textContent).toContain('需要修改密码')
    expect(host.textContent).toContain('USER')
  })

  it('does not overwrite a dirty form when auth state refreshes', async () => {
    const { host, store } = await mountPage()
    const nickname = host.querySelector<HTMLInputElement>('input[placeholder="请输入昵称"]')!
    await input(nickname, 'Local draft')
    store.setUserInfo({ ...user, nickname: 'Remote name', email: 'remote@example.com' }); await flush()
    expect(nickname.value).toBe('Local draft')
    expect(host.querySelector<HTMLInputElement>('input[placeholder="请输入邮箱"]')!.value).toBe('a@example.com')
  })

  it('syncs the store only after save succeeds and keeps failed input', async () => {
    const first = deferred<void>(); mocks.updateProfile.mockReturnValueOnce(first.promise)
    const { host, store } = await mountPage()
    await input(host.querySelector('input[placeholder="请输入昵称"]')!, ' New name ')
    button(host, '保存修改').click(); button(host, '保存修改').click(); await flush()
    expect(mocks.updateProfile).toHaveBeenCalledTimes(1)
    expect(store.userInfo?.nickname).toBe('Alice')
    first.resolve(); await flush()
    expect(store.userInfo?.nickname).toBe('New name')
    mocks.updateProfile.mockRejectedValueOnce(new Error('保存失败'))
    await input(host.querySelector('input[placeholder="请输入昵称"]')!, 'Still here')
    button(host, '保存修改').click(); await flush()
    expect(host.querySelector<HTMLInputElement>('input[placeholder="请输入昵称"]')!.value).toBe('Still here')
    expect(mocks.toast.error).toHaveBeenCalledWith('保存失败')
  })

  it('syncs a submitted snapshot without overwriting edits made while save is pending', async () => {
    const pending = deferred<void>(); mocks.updateProfile.mockReturnValue(pending.promise)
    const { host, store } = await mountPage()
    const nickname = host.querySelector<HTMLInputElement>('input[placeholder="请输入昵称"]')!
    await input(nickname, 'Submitted'); button(host, '保存修改').click(); await input(nickname, 'Newer draft')
    pending.resolve(); await flush()
    expect(store.userInfo?.nickname).toBe('Submitted')
    expect(nickname.value).toBe('Newer draft')
    store.setUserInfo({ ...user, nickname: 'Remote refresh' }); await flush()
    expect(nickname.value).toBe('Newer draft')
  })

  it('validates avatar MIME and size, restores failures, and parses only real URLs', async () => {
    const { host, store } = await mountPage()
    const before = mocks.uploadProps?.beforeUpload as (file: File) => boolean
    expect(before(new File(['x'], 'x.txt', { type: 'text/plain' }))).toBe(false)
    expect(before(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'x.png', { type: 'image/png' }))).toBe(false)
    const good = new File(['x'], 'x.png', { type: 'image/png' }); expect(before(good)).toBe(true)
    mocks.upload?.('success', good, { data: { url: 'https://cdn.test/new.png' } }); await flush()
    expect(store.userInfo?.avatar).toBe('https://cdn.test/new.png')
    expect(host.querySelector<HTMLImageElement>('img[alt="头像"]')?.src).toContain('new.png')
    expect(before(good)).toBe(true)
    mocks.upload?.('error', good); await flush()
    expect(host.querySelector<HTMLImageElement>('img[alt="头像"]')?.src).toContain('new.png')
    mocks.upload?.('success', good, { data: {} }); await flush()
    expect(mocks.toast.error).toHaveBeenCalledWith('头像上传响应无效')
  })

  it('validates password, prevents duplicates, keeps failures open, and resets on close', async () => {
    const pending = deferred<void>(); mocks.updatePassword.mockReturnValueOnce(pending.promise)
    const { host, store, router } = await mountPage()
    button(host, '修改密码').click(); await flush()
    const dialog = document.body
    const oldPwd = dialog.querySelector<HTMLInputElement>('input[placeholder="请输入原密码"]')!
    const newPwd = dialog.querySelector<HTMLInputElement>('input[placeholder*="至少6位"]')!
    const confirmPwd = dialog.querySelector<HTMLInputElement>('input[placeholder="请再次输入新密码"]')!
    button(dialog, '确认修改').click(); expect(mocks.toast.warning).toHaveBeenCalledWith('请输入原密码')
    await input(oldPwd, 'old'); await input(newPwd, '123456'); await input(confirmPwd, '654321')
    button(dialog, '确认修改').click(); expect(mocks.toast.warning).toHaveBeenCalledWith('两次输入的新密码不一致')
    await input(confirmPwd, '123456'); button(dialog, '确认修改').click(); button(dialog, '确认修改').click(); await flush()
    expect(mocks.updatePassword).toHaveBeenCalledTimes(1)
    pending.resolve(); await flush(); await new Promise(resolve => setTimeout(resolve, 0)); await flush()
    expect(mocks.logout).toHaveBeenCalledTimes(1)
    expect(mocks.updatePassword.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.logout.mock.invocationCallOrder[0])
    expect(store.userInfo).toBeNull(); expect(router.currentRoute.value.path).toBe('/login')

    mocks.updatePassword.mockRejectedValueOnce(new Error('原密码错误'))
    const second = await mountPage(); button(second.host, '修改密码').click(); await flush()
    const fields = document.body.querySelectorAll<HTMLInputElement>('input[type="password"]')
    await input(fields[0], 'old'); await input(fields[1], '123456'); await input(fields[2], '123456')
    button(document.body, '确认修改').click(); await flush()
    expect(document.body.textContent).toContain('修改密码')
    expect(mocks.toast.error).toHaveBeenCalledWith('原密码错误')
    button(document.body, '取消').click(); await flush()
    button(second.host, '修改密码').click(); await flush()
    expect([...document.body.querySelectorAll<HTMLInputElement>('input[type="password"]')].every(el => el.value === '')).toBe(true)
  })

  it('logs out locally and replaces the route even when server logout fails', async () => {
    mocks.logout.mockRejectedValueOnce(new Error('offline'))
    const { host, store, router } = await mountPage(); const replace = vi.spyOn(router, 'replace')
    button(host, '修改密码').click(); await flush()
    const fields = document.body.querySelectorAll<HTMLInputElement>('input[type="password"]')
    expect(fields[0].autocomplete).toBe('current-password')
    expect(fields[1].autocomplete).toBe('new-password')
    expect(fields[2].autocomplete).toBe('new-password')
    await input(fields[0], 'old'); await input(fields[1], '123456'); await input(fields[2], '123456')
    button(document.body, '确认修改').click(); await new Promise(resolve => setTimeout(resolve, 0)); await flush()
    expect(mocks.updatePassword.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.logout.mock.invocationCallOrder[0])
    expect(store.userInfo).toBeNull()
    expect(replace).toHaveBeenCalledWith('/login')
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it('does not toast or write state after unmount for pending operations', async () => {
    const save = deferred<void>(); mocks.updateProfile.mockReturnValue(save.promise)
    const { host, store } = await mountPage(); await input(host.querySelector('input[placeholder="请输入昵称"]')!, 'Late')
    button(host, '保存修改').click(); apps.pop()!.unmount(); host.remove(); save.resolve(); await flush()
    expect(store.userInfo?.nickname).toBe('Alice'); expect(mocks.toast.success).not.toHaveBeenCalled()

    const password = deferred<void>(); mocks.updatePassword.mockReturnValue(password.promise)
    const second = await mountPage(); button(second.host, '修改密码').click(); await flush()
    const fields = document.body.querySelectorAll<HTMLInputElement>('input[type="password"]')
    await input(fields[0], 'old'); await input(fields[1], '123456'); await input(fields[2], '123456'); button(document.body, '确认修改').click()
    apps.pop()!.unmount(); second.host.remove(); password.resolve(); await flush()
    expect(second.store.userInfo).not.toBeNull(); expect(mocks.toast.success).not.toHaveBeenCalled()
  })
})
