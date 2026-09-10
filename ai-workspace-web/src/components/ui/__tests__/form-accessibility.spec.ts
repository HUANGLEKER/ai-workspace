import { createApp, h, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
})
import AppFormItem from '../AppFormItem.vue'
import AppInput from '../AppInput.vue'
import AppTextarea from '../AppTextarea.vue'
import AppSelect from '../AppSelect.vue'
import AppTable from '../AppTable.vue'
import RunTimeline from '../../RunTimeline.vue'

const apps: ReturnType<typeof createApp>[] = []
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = '' })
async function mount(render: () => ReturnType<typeof h>) {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp({ render }); apps.push(app); app.mount(host); await nextTick()
  return host
}
describe('form and table accessibility', () => {
  it('renders canonical statuses in Chinese in tables and run timelines', async () => {
    const host = await mount(() => h('div', [
      h(AppTable, { columns: [{ key: 'status', label: '状态' }], data: [{ status: 'SUCCEEDED' }] }),
      h(RunTimeline, { steps: [{ id: 1, label: '检索', status: 'WAITING' }] })
    ]))
    expect(host.textContent).toContain('成功')
    expect(host.textContent).toContain('等待唤醒')
    expect(host.textContent).not.toContain('SUCCEEDED')
  })
  it('associates each form label with its own input, textarea and select', async () => {
    const host = await mount(() => h('div', [
      h(AppFormItem, { label: '用户名' }, () => h(AppInput, { modelValue: 'verification', disabled: true })),
      h(AppFormItem, { label: '说明' }, () => h(AppTextarea)),
      h(AppFormItem, { label: '类型' }, () => h(AppSelect, { options: [] }))
    ]))
    const controls = [host.querySelector('input'), host.querySelector('textarea'), host.querySelector('[role="combobox"]')]
    expect(controls.map(control => document.getElementById(control?.getAttribute('aria-labelledby') || '')?.textContent?.trim())).toEqual(['用户名', '说明', '类型'])
  })
  it('provides a select name without a form label and honors explicit labels', async () => {
    const host = await mount(() => h('div', [
      h(AppSelect, { options: [], placeholder: '选择知识库' }),
      h(AppInput, { 'aria-label': '搜索文档' })
    ]))
    expect(host.querySelector('[role="combobox"]')?.getAttribute('aria-label')).toBe('选择知识库')
    expect(host.querySelector('input:not([aria-hidden])')?.getAttribute('aria-label')).toBe('搜索文档')
  })
  it('makes an empty horizontally scrollable table reachable from the keyboard', async () => {
    const host = await mount(() => h(AppTable, { columns: [{ key: 'name', label: '名称', width: '1000px' }], data: [] }))
    const region = host.querySelector<HTMLElement>('[role="region"]')
    expect(region?.tabIndex).toBe(0)
    region?.focus()
    expect(document.activeElement).toBe(region)
    expect(region?.getAttribute('aria-label')).toBeTruthy()
  })
})
