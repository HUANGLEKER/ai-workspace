import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getDashboardStats: vi.fn(),
  getDashboardSystemStats: vi.fn(),
  getDashboardWorkspace: vi.fn(),
  getServiceHealth: vi.fn(),
  push: vi.fn(),
  auth: {
    isAdmin: false,
    userInfo: { username: 'tester', nickname: '测试用户' }
  }
}))

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  })
})

vi.mock('@/api/dashboard', () => ({
  getDashboardStats: mocks.getDashboardStats,
  getDashboardSystemStats: mocks.getDashboardSystemStats,
  getDashboardWorkspace: mocks.getDashboardWorkspace
}))
vi.mock('@/api/monitor', () => ({ getServiceHealth: mocks.getServiceHealth }))
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, useRouter: () => ({ push: mocks.push }) }
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => mocks.auth }))

import DashboardPage from '../index.vue'

const stats = {
  todaySessions: 3,
  kbCount: 2,
  docCount: 8,
  fileCount: 5,
  tokenTotal: 2400,
  todayTokens: 1200
}
const workspace = {
  kpis: [{ key: 'agents', label: 'Agent', value: 4 }],
  recent: {
    knowledgeBases: [{ id: 42, title: '产品知识库', updatedAt: '2026-07-13T10:00:00+08:00', path: 'https://untrusted.example' }]
  },
  activities: [{ resourceId: 42, type: 'knowledgeBases', title: '产品知识库', occurredAt: '2026-07-13T10:00:00+08:00', path: 'https://untrusted.example' }],
  systemStatus: [{ key: 'mysql', label: 'MySQL', status: 'UP' as const }]
}

const apps: Array<ReturnType<typeof createApp>> = []

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
}

async function mountPage() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(DashboardPage)
  app.mount(host)
  apps.push(app)
  await nextTick()
  return host
}

function findButton(host: HTMLElement, text: string) {
  return [...host.querySelectorAll('button')].find((button) => button.textContent?.includes(text))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth.isAdmin = false
})

afterEach(() => {
  apps.splice(0).forEach((app) => app.unmount())
  document.body.innerHTML = ''
})

describe('dashboard page data states', () => {
  it('shows loading until both requests settle and renders successful data', async () => {
    let resolveStats!: (value: typeof stats) => void
    let resolveWorkspace!: (value: typeof workspace) => void
    mocks.getDashboardStats.mockReturnValue(new Promise((resolve) => { resolveStats = resolve }))
    mocks.getDashboardWorkspace.mockReturnValue(new Promise((resolve) => { resolveWorkspace = resolve }))

    const host = await mountPage()
    expect(host.textContent).toContain('加载中')
    resolveStats(stats)
    await flush()
    expect(host.textContent).toContain('加载中')
    resolveWorkspace(workspace)
    await flush()

    expect(host.textContent).not.toContain('加载中')
    expect(host.textContent).toContain('产品知识库')
    expect(host.textContent).toContain('1.2k')
    expect(host.textContent).not.toContain('服务状态')
  })

  it('keeps workspace data when stats fails', async () => {
    mocks.getDashboardStats.mockRejectedValue(new Error('stats down'))
    mocks.getDashboardWorkspace.mockResolvedValue(workspace)
    const host = await mountPage()
    await flush()
    expect(host.textContent).toContain('部分工作台数据暂时不可用')
    expect(host.textContent).toContain('产品知识库')
    expect(host.textContent).toContain('—')
  })

  it('keeps stats data when workspace fails', async () => {
    mocks.getDashboardStats.mockResolvedValue(stats)
    mocks.getDashboardWorkspace.mockRejectedValue(new Error('workspace down'))
    const host = await mountPage()
    await flush()
    expect(host.textContent).toContain('部分工作台数据暂时不可用')
    expect(host.textContent).toContain('1.2k')
    expect(host.textContent).toContain('暂无最近任务')
    expect(host.textContent).not.toContain('服务状态')
  })

  it('shows a full error and retries both requests', async () => {
    mocks.getDashboardStats.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(stats)
    mocks.getDashboardWorkspace.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(workspace)
    const host = await mountPage()
    await flush()
    expect(host.textContent).toContain('工作台数据加载失败')

    findButton(host, '重新加载')!.click()
    await flush()
    expect(mocks.getDashboardStats).toHaveBeenCalledTimes(2)
    expect(mocks.getDashboardWorkspace).toHaveBeenCalledTimes(2)
    expect(host.textContent).not.toContain('工作台数据加载失败')
    expect(host.textContent).toContain('产品知识库')
  })

  it('uses a trusted knowledge-base route with the real id', async () => {
    mocks.getDashboardStats.mockResolvedValue(stats)
    mocks.getDashboardWorkspace.mockResolvedValue(workspace)
    const host = await mountPage()
    await flush()
    findButton(host, '继续')!.click()
    expect(mocks.push).toHaveBeenCalledWith({ path: '/knowledge/document', query: { kbId: '42' } })

    mocks.push.mockClear()
    findButton(host, '知识库 ·')!.click()
    expect(mocks.push).toHaveBeenCalledWith({ path: '/knowledge/document', query: { kbId: '42' } })
  })

  it('uses the eighth activity resource id without title/time collisions', async () => {
    const sharedTime = '2026-07-13T10:00:00+08:00'
    const activities = [
      ...Array.from({ length: 6 }, (_, index) => ({
        resourceId: index + 1,
        type: 'chats',
        title: `对话 ${index + 1}`,
        occurredAt: sharedTime,
        path: '/untrusted'
      })),
      { resourceId: 41, type: 'knowledgeBases', title: '同名知识库', occurredAt: sharedTime, path: '/wrong' },
      { resourceId: 42, type: 'knowledgeBases', title: '同名知识库', occurredAt: sharedTime, path: '/wrong' }
    ]
    mocks.getDashboardStats.mockResolvedValue(stats)
    mocks.getDashboardWorkspace.mockResolvedValue({ ...workspace, activities })
    const host = await mountPage()
    await flush()

    const activityButtons = [...host.querySelectorAll('button')].filter((button) => button.textContent?.includes('同名知识库'))
    expect(activityButtons).toHaveLength(2)
    activityButtons[1].click()
    expect(mocks.push).toHaveBeenCalledWith({ path: '/knowledge/document', query: { kbId: '42' } })
  })

  it('shows administrator actions only to administrators', async () => {
    mocks.getDashboardStats.mockResolvedValue(stats)
    mocks.getDashboardWorkspace.mockResolvedValue({ ...workspace, recent: {}, activities: [] })
    let host = await mountPage()
    await flush()
    expect(host.textContent).not.toContain('系统监控')
    expect(host.textContent).toContain('暂无最近任务')
    apps.pop()!.unmount()
    host.remove()

    mocks.auth.isAdmin = true
    mocks.getDashboardSystemStats.mockResolvedValue({ ...stats, tokenTotal: 9800, todayTokens: 3200 })
    mocks.getServiceHealth.mockResolvedValue([
      { name: 'MySQL', target: '', status: 'UP', latency: 3, message: null },
      { name: 'Redis', target: '', status: 'DOWN', latency: 8, message: 'offline' }
    ])
    host = await mountPage()
    await flush()
    expect(host.textContent).toContain('系统监控')
    expect(host.textContent).toContain('管理员')
    expect(mocks.getDashboardSystemStats).toHaveBeenCalledTimes(1)
    expect(mocks.getDashboardStats).toHaveBeenCalledTimes(1)
    expect(mocks.getServiceHealth).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('9.8k')
    expect(host.textContent).toContain('正常')
    expect(host.textContent).toContain('异常')
  })

  it('clears stale administrator usage and health when a refresh fails', async () => {
    mocks.auth.isAdmin = true
    mocks.getDashboardSystemStats.mockResolvedValueOnce({ ...stats, tokenTotal: 9800 }).mockRejectedValueOnce(new Error('stats down'))
    mocks.getDashboardWorkspace.mockRejectedValueOnce(new Error('workspace down')).mockResolvedValueOnce(workspace)
    mocks.getServiceHealth.mockResolvedValueOnce([{ name: 'MySQL', target: '', status: 'UP', latency: 3, message: null }]).mockRejectedValueOnce(new Error('health down'))
    const host = await mountPage()
    await flush()
    expect(host.textContent).toContain('9.8k')
    expect(host.textContent).toContain('正常')

    findButton(host, '重新加载')!.click()
    await flush()
    expect(host.textContent).toContain('部分工作台数据暂时不可用')
    expect(host.textContent).not.toContain('9.8k')
    expect(host.textContent).not.toContain('正常')
  })
})
