import { createApp, h, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
})
import ConversationSidebar from '../ConversationSidebar.vue'

let app: ReturnType<typeof createApp> | undefined
afterEach(() => { app?.unmount(); document.body.innerHTML = ''; vi.restoreAllMocks() })
async function setup() {
  const session = { id: 7, title: '原来的名称', updateTime: new Date().toISOString(), pinned: false, favorite: false }
  const rename = vi.fn(), select = vi.fn()
  const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null)
  const host = document.createElement('div'); document.body.append(host)
  app = createApp({ render: () => h(ConversationSidebar, { sessions: [session], currentId: 7, onRename: rename, onSelect: select }) })
  app.mount(host); await nextTick()
  const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="会话更多操作"]')!
  trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 0)); await nextTick()
  const menu = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(el => el.textContent?.includes('重命名'))!
  expect(menu).toBeTruthy()
  menu.click()
  await new Promise(resolve => setTimeout(resolve, 0)); await nextTick()
  expect(prompt).not.toHaveBeenCalled()
  const input = host.querySelector<HTMLInputElement>('input[aria-label="会话名称"]')!
  expect(input).not.toBeNull()
  return { host, input, rename, select, session }
}
function type(input: HTMLInputElement, value: string) { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })) }

describe('inline conversation renaming', () => {
  it('edits the existing title in place and saves once when focus leaves', async () => {
    const { host, input, rename, select, session } = await setup()
    expect(input.value).toBe(session.title)
    expect(document.activeElement).toBe(input)
    expect(input.selectionEnd! - input.selectionStart!).toBe(session.title.length)
    type(input, '  修改后的名称  ')
    host.querySelector<HTMLInputElement>('input[placeholder="搜索对话"]')!.focus()
    await nextTick()
    expect(rename).toHaveBeenCalledExactlyOnceWith(session, '修改后的名称')
    expect(select).not.toHaveBeenCalled()
    expect(host.querySelector('input[aria-label="会话名称"]')).toBeNull()
  })
  it('saves on Enter without submitting twice on blur', async () => {
    const { input, rename, session } = await setup()
    type(input, '回车保存')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    input.dispatchEvent(new FocusEvent('blur'))
    await nextTick()
    expect(rename).toHaveBeenCalledExactlyOnceWith(session, '回车保存')
  })
  it('cancels with Escape and does not save on the following blur', async () => {
    const { input, rename, host } = await setup()
    type(input, '放弃的名称')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    input.dispatchEvent(new FocusEvent('blur'))
    await nextTick()
    expect(rename).not.toHaveBeenCalled()
    expect(host.textContent).toContain('原来的名称')
  })
  it.each(['   ', '原来的名称'])('does not save an empty or unchanged title: %s', async value => {
    const { input, rename } = await setup()
    type(input, value); input.blur(); await nextTick()
    expect(rename).not.toHaveBeenCalled()
  })
  it('does not save when Enter confirms a Chinese IME candidate', async () => {
    const { input, rename, host } = await setup()
    type(input, '中文名称')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
    await nextTick()
    expect(rename).not.toHaveBeenCalled()
    expect(host.querySelector('input[aria-label="会话名称"]')).toBe(input)
  })
})
