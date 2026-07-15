import { createApp, nextTick, type Component } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  pageUsers: vi.fn(), addUser: vi.fn(), updateUser: vi.fn(), deleteUser: vi.fn(), toggleUserStatus: vi.fn(),
  pageModels: vi.fn(), addModel: vi.fn(), updateModel: vi.fn(), deleteModel: vi.fn(), toggleModelStatus: vi.fn(),
  pageJobs: vi.fn(), listHandlers: vi.fn(), addJob: vi.fn(), updateJob: vi.fn(), deleteJob: vi.fn(),
  changeJobStatus: vi.fn(), runJob: vi.fn(), pageJobLogs: vi.fn(), cleanJobLogs: vi.fn(),
  confirm: vi.fn(),
  toastError: vi.fn(), toastSuccess: vi.fn(), toastWarning: vi.fn(), toastInfo: vi.fn(),
}))

vi.mock('@/api/system', () => ({ pageUsers: api.pageUsers, addUser: api.addUser, updateUser: api.updateUser, deleteUser: api.deleteUser, toggleUserStatus: api.toggleUserStatus }))
vi.mock('@/api/chat', async (original) => ({ ...(await original<Record<string, unknown>>()), pageModels: api.pageModels, addModel: api.addModel, updateModel: api.updateModel, deleteModel: api.deleteModel, toggleModelStatus: api.toggleModelStatus }))
vi.mock('@/api/job', () => ({ pageJobs: api.pageJobs, listHandlers: api.listHandlers, addJob: api.addJob, updateJob: api.updateJob, deleteJob: api.deleteJob, changeJobStatus: api.changeJobStatus, runJob: api.runJob, pageJobLogs: api.pageJobLogs, cleanJobLogs: api.cleanJobLogs }))
vi.mock('@/components/ui/confirm', () => ({ confirm: api.confirm, alertBox: vi.fn(), confirmState: {} }))
vi.mock('@/components/ui/toast', () => ({
  toast: { error: api.toastError, success: api.toastSuccess, warning: api.toastWarning, info: api.toastInfo },
  toastState: { items: [] },
}))

Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })

const mounted: Array<{ app: ReturnType<typeof createApp>; host: HTMLElement }> = []
const flush = async () => { await nextTick(); await Promise.resolve(); await nextTick() }
async function mountPage(component: Component, pinia = createPinia()) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(component)
  app.use(pinia)
  app.mount(host)
  mounted.push({ app, host })
  await flush()
  return { host, pinia }
}
const button = (text: string) => [...document.querySelectorAll('button')].find(node => node.textContent?.trim() === text) as HTMLButtonElement
const click = (element: Element) => (element as HTMLElement).click()
const activate = (element: Element) => {
  element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  click(element)
}

beforeEach(() => {
  vi.clearAllMocks()
  api.pageUsers.mockResolvedValue({ records: [], total: 0 })
  api.pageModels.mockResolvedValue({ records: [], total: 0 })
  api.pageJobs.mockResolvedValue({ records: [], total: 0 })
  api.pageJobLogs.mockResolvedValue({ records: [], total: 0 })
  api.listHandlers.mockResolvedValue(['syncJob'])
  api.confirm.mockResolvedValue(false)
})
afterEach(() => { mounted.splice(0).forEach(({ app, host }) => { app.unmount(); host.remove() }); document.body.innerHTML = '' })

describe('real system route pages', () => {
  it('keeps Job task and log requests independent across tab switches', async () => {
    let releaseJobs!: (value: unknown) => void
    api.pageJobs.mockReturnValueOnce(new Promise(resolve => { releaseJobs = resolve }))
    api.pageJobLogs.mockResolvedValue({ records: [{ id: 9, jobId: 1, jobName: '日志任务', invokeTarget: 'syncJob', status: 0, createTime: '2026-07-15' }], total: 1 })
    const JobPage = (await import('../job/index.vue')).default
    const { host } = await mountPage(JobPage)
    activate(button('执行日志'))
    await flush()
    expect(api.pageJobLogs).toHaveBeenCalledOnce()
    expect(host.textContent).toContain('日志任务')
    releaseJobs({ records: [{ id: 1, jobName: '旧任务', invokeTarget: 'syncJob', cronExpression: '0 * * * * ?', status: 1 }], total: 1 })
    await flush()
    expect(host.textContent).toContain('日志任务')
  })

  it('guards duplicate immediate Job runs', async () => {
    let release!: () => void
    api.pageJobs.mockResolvedValue({ records: [{ id: 1, jobName: '同步', invokeTarget: 'syncJob', cronExpression: '0 * * * * ?', status: 1 }], total: 1 })
    api.runJob.mockReturnValue(new Promise<void>(resolve => { release = resolve }))
    const JobPage = (await import('../job/index.vue')).default
    await mountPage(JobPage)
    const run = button('执行')
    click(run); click(run)
    await flush()
    expect(api.runJob).toHaveBeenCalledOnce()
    release()
  })

  it('asks explicitly before disabling the current user', async () => {
    api.pageUsers.mockResolvedValue({ records: [{ id: 7, username: 'admin', nickname: 'Admin', email: '', status: 1 }], total: 1 })
    const UserPage = (await import('../user/index.vue')).default
    const pinia = createPinia()
    const { useAuthStore } = await import('@/stores/auth')
    useAuthStore(pinia).setUserInfo({ userId: 7, username: 'admin', nickname: 'Admin', avatar: '', roles: ['ADMIN'], isAdmin: true })
    await mountPage(UserPage, pinia)
    click(document.querySelector('[role="switch"]')!)
    await flush()
    expect(api.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: '停用当前账户？', danger: true }))
    expect(api.toggleUserStatus).not.toHaveBeenCalled()
  })

  it('submits a whitelisted model payload without an empty API key', async () => {
    api.addModel.mockResolvedValue(undefined)
    const ModelPage = (await import('../model/index.vue')).default
    await mountPage(ModelPage)
    click(button('新增模型')); await flush()
    await new Promise(resolve => setTimeout(resolve, 100))
    expect((document.activeElement as HTMLInputElement)?.placeholder).toBe('如 gpt-4o、deepseek-chat')
    const set = (placeholder: string, value: string) => {
      const input = document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!
      input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    set('如 gpt-4o、deepseek-chat', ' gpt-test ')
    set('如 OpenAI、DeepSeek、Ollama', ' OpenAI ')
    click(button('确认添加')); await flush()
    expect(api.addModel).toHaveBeenCalledWith({ modelName: 'gpt-test', provider: 'OpenAI', apiUrl: '', enabled: 1 })
  })

  it('does not reload or commit after a model mutation is unmounted', async () => {
    let release!: () => void
    api.addModel.mockReturnValue(new Promise<void>(resolve => { release = resolve }))
    const ModelPage = (await import('../model/index.vue')).default
    await mountPage(ModelPage)
    click(button('新增模型')); await flush()
    const set = (placeholder: string, value: string) => {
      const input = document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!
      input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    set('如 gpt-4o、deepseek-chat', 'm')
    set('如 OpenAI、DeepSeek、Ollama', 'p')
    click(button('确认添加')); await flush()
    const mountedPage = mounted.pop()!
    mountedPage.app.unmount(); mountedPage.host.remove()
    release(); await flush()
    expect(api.pageModels).toHaveBeenCalledOnce()
  })

  it.each([
    ['user', async () => {
      api.pageUsers.mockResolvedValue({ records: [{ id: 8, username: 'other', nickname: 'Other', email: '', status: 1 }], total: 1 })
      return (await import('../user/index.vue')).default
    }, api.deleteUser],
    ['model', async () => {
      api.pageModels.mockResolvedValue({ records: [{ id: 8, modelName: 'm', provider: 'p', enabled: 1 }], total: 1 })
      return (await import('../model/index.vue')).default
    }, api.deleteModel],
  ])('does not emit a %s delete error toast after unmount', async (_name, load, remove) => {
    let reject!: (cause: Error) => void
    remove.mockReturnValueOnce(new Promise((_resolve, rejectPromise) => { reject = rejectPromise }))
    api.confirm.mockResolvedValueOnce(true)
    await mountPage(await load())
    click(button('删除')); await flush()
    const mountedPage = mounted.pop()!
    mountedPage.app.unmount(); mountedPage.host.remove()
    reject(new Error('late delete failure')); await flush()
    expect(api.toastError).not.toHaveBeenCalled()
  })

  it('keeps the Job form open and shows a server cron rejection', async () => {
    api.addJob.mockRejectedValue(new Error('cron 表达式范围无效'))
    const JobPage = (await import('../job/index.vue')).default
    await mountPage(JobPage)
    click(button('新建任务')); await flush()
    const inputs = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')]
    const change = (input: HTMLInputElement, value: string) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })) }
    change(inputs[0], '测试任务')
    change(inputs[1], '61 * * * * ?')
    click(button('确认创建')); await flush()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('cron 表达式范围无效')
  })
})
