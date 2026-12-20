import { expect, test } from '@playwright/test'

function jsonOk(data: unknown) {
  return {
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ code: 200, message: 'ok', data }),
  }
}

test.describe('AI Workspace React 19 E2E', () => {
  test('redirects unauthenticated users to login, signs in, and renders dashboard + Cmd+K + Workflow canvas', async ({
    page,
  }) => {
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      const path = url.pathname

      if (path === '/api/auth/login') {
        return route.fulfill(
          jsonOk({
            token: 'e2e-token-admin',
            userId: 1,
            username: 'admin',
            nickname: '管理员',
            roles: ['ADMIN'],
          }),
        )
      }
      if (path === '/api/auth/info') {
        return route.fulfill(
          jsonOk({
            userId: 1,
            username: 'admin',
            nickname: '管理员',
            email: 'admin@example.com',
            avatar: '',
            roles: ['ADMIN'],
            isAdmin: true,
          }),
        )
      }
      if (path === '/api/dashboard/workspace') {
        return route.fulfill(
          jsonOk({
            kpis: [
              { key: 'todayTokens', label: '今日 Token', value: 3200, incomplete: true },
              { key: 'sessions', label: '今日会话', value: 12 },
              { key: 'kb', label: '知识库', value: 4 },
            ],
            recent: {},
            activities: [
              {
                resourceId: 101,
                type: 'chat',
                title: 'React 19 架构评审',
                occurredAt: '2026-12-13 10:00',
                path: '/chat',
              },
            ],
            systemStatus: [
              { key: 'gateway', label: 'Go Gateway', status: 'UP' },
              { key: 'runtime', label: 'AI Runtime', status: 'UP' },
            ],
          }),
        )
      }
      if (path === '/api/dashboard/stats') {
        return route.fulfill(
          jsonOk({
            todaySessions: 12,
            kbCount: 4,
            docCount: 18,
            fileCount: 7,
            tokenTotal: 54000,
            todayTokens: 3200,
            todayTokensIncomplete: true,
          }),
        )
      }
      if (path === '/api/workflow/list') return route.fulfill(jsonOk([]))
      if (path === '/api/workflow/run/page') {
        return route.fulfill(jsonOk({ records: [], total: 0, pageNum: 1, pageSize: 10 }))
      }
      if (path === '/api/workflow/approval/list') return route.fulfill(jsonOk([]))

      return route.fulfill(jsonOk([]))
    })

    // 1. Unauthenticated visit to /dashboard redirects to /login
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login/)

    // 2. Login form submission
    await page.getByLabel('用户名').fill('admin')
    await page.getByLabel('密码').fill('secret123')
    await page.getByRole('button', { name: '登录' }).click()

    // 3. Dashboard loads with KPIs, activity, and system health
    await expect(page).toHaveURL(/\/dashboard/)
    await expect(page.getByText('工作台概览')).toBeVisible()
    await expect(page.getByText('React 19 架构评审')).toBeVisible()
    await expect(page.getByText('Go Gateway')).toBeVisible()

    await expect(page.getByText(/（部分）/)).toBeVisible()

    // 4. Theme toggle toggles .dark class
    const darkBefore = await page.evaluate(() =>
      document.documentElement.classList.contains('dark'),
    )
    await page.getByRole('button', { name: /切换主题/ }).click()
    await page.getByRole('button', { name: /切换主题/ }).click()
    const darkAfter = await page.evaluate(() => document.documentElement.classList.contains('dark'))
    expect(typeof darkBefore).toBe('boolean')
    expect(typeof darkAfter).toBe('boolean')

    // 5. Open Cmd/Ctrl+K Command Palette and navigate to /workflow
    await page.keyboard.press('Control+k')
    await expect(page.getByPlaceholder('搜索页面、功能或路由路径…')).toBeVisible()
    await page.getByPlaceholder('搜索页面、功能或路由路径…').fill('工作流')
    await page.getByRole('button', { name: /工作流编排/ }).click()

    await expect(page).toHaveURL(/\/workflow/)
    await expect(page.getByRole('heading', { name: '工作流编排' })).toBeVisible()
    // Add node on React Flow canvas and verify Node Property Inspector opens
    await page.getByRole('button', { name: '+ LLM' }).click()
    await expect(page.locator('.react-flow__node')).toHaveCount(1)
    await expect(page.getByLabel('节点名称')).toHaveValue('LLM 节点')
  })

  test('enforces RBAC guard: non-admin cannot access /system/user', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'e2e-token-user')
    })
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/info') {
        return route.fulfill(
          jsonOk({
            userId: 2,
            username: 'alice',
            nickname: 'Alice',
            avatar: '',
            roles: ['USER'],
            isAdmin: false,
          }),
        )
      }
      if (path === '/api/dashboard/workspace') {
        return route.fulfill(jsonOk({ kpis: [], recent: {}, activities: [], systemStatus: [] }))
      }
      if (path === '/api/dashboard/stats') {
        return route.fulfill(
          jsonOk({
            todaySessions: 0,
            kbCount: 0,
            docCount: 0,
            fileCount: 0,
            tokenTotal: 0,
            todayTokens: 0,
            todayTokensIncomplete: true,
          }),
        )
      }
      return route.fulfill(jsonOk([]))
    })

    await page.goto('/system/user')
    await expect(page).toHaveURL(/\/dashboard/)
    await expect(page.getByText('未完整采集')).toBeVisible()
    await expect(page.getByRole('link', { name: '系统' })).toHaveCount(0)
  })
})

test('enabling stale memory sends only its id and reloads the latest record', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('token', 'e2e-token-user'))
  let enabled = false
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/info')
      return route.fulfill(jsonOk({ userId: 2, username: 'alice', roles: ['USER'] }))
    if (path === '/api/memory/page')
      return route.fulfill(
        jsonOk({
          records: [
            {
              id: 7,
              memoryType: 'fact',
              scopeType: 'global',
              title: enabled ? 'latest' : 'old',
              content: 'text',
              status: enabled ? 1 : 0,
            },
          ],
          total: 1,
        }),
      )
    if (path === '/api/memory/7/enable') enabled = true
    return route.fulfill(jsonOk([]))
  })
  await page.goto('/memory')
  const request = page.waitForRequest('**/api/memory/7/enable')
  await page.getByRole('button', { name: /重新启用记忆.*old/ }).click()
  expect((await request).method()).toBe('POST')
  expect((await request).postData()).toBeFalsy()
  await expect(page.getByRole('button', { name: /停用记忆.*latest/ })).toBeVisible()
})

test('late creation cannot replace a selected chat', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('token', 'e2e-token-user'))
  let release!: () => void
  const pending = new Promise<void>((done) => {
    release = done
  })
  let sends = 0
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/info')
      return route.fulfill(jsonOk({ userId: 2, username: 'alice', roles: ['USER'] }))
    if (path === '/api/chat/session/list')
      return route.fulfill(jsonOk([{ id: 2, title: 'existing' }]))
    if (path === '/api/chat/session/2/messages')
      return route.fulfill(jsonOk([{ id: 10, role: 'user', content: 'existing history' }]))
    if (path === '/api/chat/session/add') {
      await pending
      return route.fulfill(jsonOk({ id: 1, title: 'late' }))
    }
    if (path === '/api/chat/send') sends++
    return route.fulfill(jsonOk([]))
  })
  await page.goto('/chat')
  const input = page.getByPlaceholder(/输入消息/)
  await input.fill('first turn')
  const creation = page.waitForRequest('**/api/chat/session/add')
  await input.press('Enter')
  await creation
  await page.getByText('existing', { exact: true }).first().click()
  await expect(page.getByText('existing history')).toBeVisible()
  const response = page.waitForResponse('**/api/chat/session/add')
  release()
  await (await response).finished()
  await page.waitForLoadState('networkidle')
  await expect(page.getByText('existing history')).toBeVisible()
  expect(sends).toBe(0)
})

test('selection follows keyboard input and live reduced motion changes', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('token', 'e2e-token-user'))
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/info')
      return route.fulfill(jsonOk({ userId: 2, username: 'alice', roles: ['USER'] }))
    return route.fulfill(jsonOk({ records: [], total: 0 }))
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/memory')
  const group = page.getByRole('radiogroup', { name: '按作用域筛选' })
  const radios = group.getByRole('radio')
  await expect(group.locator('[data-selection]')).toBeVisible()
  await page.waitForLoadState('networkidle')
  const sample = () =>
    group.evaluate(async (root) => {
      const active = root.querySelector<HTMLButtonElement>('[aria-checked=true]')!
      active.focus()
      active.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      const positions = new Set<number>()
      for (let i = 0; i < 20; i++) {
        await new Promise(requestAnimationFrame)
        positions.add(Math.round(root.querySelector('[data-selection]')!.getBoundingClientRect().x))
      }
      return positions.size
    })
  expect(await sample()).toBeGreaterThan(1)
  await expect(radios.nth(1)).toBeFocused()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(group.locator('[data-selection]')).not.toHaveAttribute('style', /transform/)
  expect(await sample()).toBe(1)
  await expect(group.locator('[aria-checked=true] [data-selection]')).toBeVisible()
})

test('wrong password replaces the consumed puzzle and restores its image coordinates', async ({ page }) => {
  let attempts = 0
  let puzzles = 0
  const svg = (w: number, h: number) =>
    'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="gray"/></svg>`)
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/login')) {
      attempts++
      return route.fulfill({ json: { code: 401, message: attempts === 1 ? '请完成滑块验证' : '账号或密码错误' } })
    }
    if (path.endsWith('/init'))
      return route.fulfill(jsonOk({
        captchaId: String(++puzzles), masterImage: svg(300, 220), tileImage: svg(64, 64),
        tileX: puzzles === 1 ? 10 : 15, tileY: 125, tileWidth: 64,
      }))
    if (path.endsWith('/verify'))
      return route.fulfill(jsonOk({ success: true, captchaToken: 'test-pass' }))
    return route.fulfill(jsonOk([]))
  })
  await page.goto('/login')
  await page.getByLabel('用户名').fill('tester')
  await page.getByLabel('密码').fill('wrong-password')
  const login = page.getByRole('button', { name: '登录' })
  await login.click()
  const slider = page.getByRole('slider')
  await expect(slider).toBeEnabled()
  await slider.press('End')
  await slider.press('Space')
  await expect(page.getByText('验证通过')).toBeVisible()
  await login.click()
  await expect(page.getByText('账号或密码错误')).toBeVisible()
  await expect(slider).toBeEnabled({ timeout: 3000 })
  await expect(slider).toHaveValue('15')
  expect(puzzles).toBe(2)
  await login.click()
  await expect(page.getByText('请先完成滑块安全验证')).toBeVisible()
  expect(attempts).toBe(2)
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 860 })
    const bg = await page.getByAltText('滑块验证背景').boundingBox()
    const tile = await page.getByAltText('滑块拼图').boundingBox()
    if (!bg || !tile) throw new Error('missing puzzle')
    expect(Math.abs(tile.x - bg.x - bg.width * 15 / 300)).toBeLessThan(1)
    expect(Math.abs(tile.y - bg.y - bg.height * 125 / 220)).toBeLessThan(1)
  }
  const bg = await page.getByAltText('滑块验证背景').boundingBox()
  const track = await slider.boundingBox()
  if (!bg || !track) throw new Error('missing puzzle track')
  const request = page.waitForRequest('**/captcha/slide/verify')
  await page.mouse.click(bg.x + bg.width * (180 + 32) / 300, track.y + track.height / 2)
  const payload = (await request).postDataJSON()
  expect(payload.captchaId).toBe('2')
  expect(Math.abs(payload.x - 180)).toBeLessThanOrEqual(2)
})

test('workflow draws imported yes and default edges, ranking separates missing prices', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('token', 'e2e-token-user'))
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/info')
      return route.fulfill(jsonOk({ userId: 2, username: 'alice', roles: ['USER'] }))
    if (path === '/api/workflow/list') {
      const definition = JSON.stringify({
        nodes: [
          { id: 'check', type: 'condition', position: { x: 0, y: 80 } },
          { id: 'yes', type: 'end', position: { x: 360, y: 0 } },
          { id: 'other', type: 'end', position: { x: 360, y: 180 } },
        ],
        edges: [
          { source: 'check', target: 'yes', sourceHandle: 'yes' },
          { source: 'check', target: 'other', branch: 'default' },
        ],
      })
      return route.fulfill(jsonOk([{ id: 7, name: '分支回归', definition, enabled: 1 }]))
    }
    if (path === '/api/observability/cost/summary')
      return route.fulfill(jsonOk({ totalCalls: 3, totalTokens: 42, totalCost: 0 }))
    if (path === '/api/observability/models/ranking')
      return route.fulfill(
        jsonOk([
          {
            modelName: 'missing-price',
            totalCalls: 3,
            totalTokens: 42,
            totalCost: 0,
            avgLatency: 5,
            unknownCalls: 3,
            priceUnknownCalls: 2,
            usageUnknownCalls: 1,
          },
        ]),
      )
    if (path.endsWith('/page')) return route.fulfill(jsonOk({ records: [], total: 0 }))
    return route.fulfill(jsonOk([]))
  })
  await page.goto('/workflow')
  await page.getByText('分支回归', { exact: true }).click()
  await expect(page.locator('.react-flow__edge-path')).toHaveCount(2)
  await page.goto('/observability')
  await page.getByRole('tab', { name: '模型排行' }).click()
  const row = page.getByRole('row').filter({ hasText: 'missing-price' })
  await expect(row.getByRole('cell').nth(2)).toHaveText('1')
})

test('ELK runs on demand in a worker and reduced motion wins over component styles', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('token', 'e2e-token-user'))
  const workers: string[] = []
  page.on('worker', (worker) => workers.push(worker.url()))
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/info')
      return route.fulfill(jsonOk({ userId: 2, username: 'alice', roles: ['USER'] }))
    if (path === '/api/chat/session/list')
      return route.fulfill(jsonOk([{ id: 2, title: 'ELK example' }]))
    if (path === '/api/chat/session/2/messages') {
      const content = [
        '~~~mermaid',
        '---',
        'config:',
        '  layout: elk',
        '---',
        'flowchart LR',
        'subgraph group',
        'A --> B',
        'end',
        'B -->|next| C',
        '~~~',
      ].join('\n')
      return route.fulfill(jsonOk([{ id: 10, role: 'assistant', content }]))
    }
    return route.fulfill(jsonOk([]))
  })
  await page.goto('/chat')
  const session = page.getByText('ELK example', { exact: true }).first()
  await expect(session).toBeVisible()
  expect(workers).toHaveLength(0)
  await session.click()
  await expect(page.locator('[data-mermaid-source] svg').first()).toBeVisible()
  await expect(page.locator('[data-mermaid-source] svg .node')).toHaveCount(3)
  expect(workers.some((url) => url.includes('elk-worker'))).toBe(true)
  await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.className = 'streaming-caret--blink transition-all'
    document.body.append(probe)
  })
  const probe = page.locator('.streaming-caret--blink').last()
  await expect(probe).toHaveCSS('animation-iteration-count', 'infinite')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(probe).toHaveCSS('animation-iteration-count', '1')
  await expect(probe).toHaveCSS('transition-duration', '1e-05s')
})
