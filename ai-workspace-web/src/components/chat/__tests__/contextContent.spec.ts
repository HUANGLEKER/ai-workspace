import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.hoisted(() => Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }))
import ArtifactPanel from '../ArtifactPanel.vue'
import CitationPanel from '../CitationPanel.vue'
import { createPinia } from 'pinia'
import { TooltipProvider } from 'radix-vue'

const apps: Array<ReturnType<typeof createApp>> = []
afterEach(() => { apps.splice(0).forEach((app) => app.unmount()); document.body.innerHTML = '' })

describe('context content', () => {
  it('teleports fullscreen Artifact outside transformed overflow ancestors and restores inline', async () => {
    const host = document.createElement('div'); host.style.transform = 'translateX(0)'; host.style.overflow = 'hidden'; document.body.appendChild(host)
    const fullscreen = ref(true)
    const artifact = { id: 'code-1', title: 'Code', type: 'code', content: 'const x = 1' } as any
    const app = createApp({ render: () => h(TooltipProvider, null, { default: () => h(ArtifactPanel, { artifacts: [artifact], activeId: artifact.id, active: artifact, fullscreen: fullscreen.value, onToggleFullscreen: () => { fullscreen.value = !fullscreen.value } }) }) })
    app.use(createPinia()); app.mount(host); apps.push(app)
    await nextTick()
    const full = document.body.querySelector('[data-artifact-panel]')!
    expect(host.contains(full)).toBe(false)
    expect(full.className).toContain('fixed')
    expect(full.className).toContain('z-[7200]')
    fullscreen.value = false; await nextTick()
    expect(host.contains(document.body.querySelector('[data-artifact-panel]'))).toBe(true)
  })

  it('renders complete citation metadata, entities and relations', async () => {
    const host = document.createElement('div'); document.body.appendChild(host)
    const source = { document_id: 'd1', file_name: 'guide.pdf', content: 'content', score: 0.8, rerank_score: 0.9, section_title: 'Intro', token_count: 42, cited: true, source_kind: 'ocr', page_no: 2, quote: 'quote', entities: Array.from({ length: 8 }, (_, i) => `entity-${i}`), relations: [{ from: 'A', to: 'B', type: 'uses', apiKey: 'relation-api-key', nested: { access_token: 'relation-token', children: [{ password: 'relation-password', credential: 'relation-credential', client_secret: 'relation-secret' }] } }], tokenizer: 'visible-tokenizer', tokenCount: 17, safe_meta: { label: 'visible-meta', apiKey: 'hidden-api-key', nested: { access_token: 'hidden-token', cookie: 'hidden-cookie', client_secret: 'hidden-client-secret', private_key: 'hidden-private-key', 'x-api-key': 'hidden-x-api-key', clientCredential: 'hidden-client-credential' } }, refreshToken: 'hidden-refresh' }
    const app = createApp({ render: () => h(CitationPanel, { sources: [source] }) }); app.mount(host); apps.push(app)
    ;(host.querySelector('button') as HTMLElement).click(); await nextTick(); await nextTick()
    expect(host.textContent).toContain('Intro'); expect(host.textContent).toContain('0.9'); expect(host.textContent).toContain('42'); expect(host.textContent).toContain('已引用'); expect(host.textContent).toContain('entity-7'); expect(host.textContent).toContain('uses')
    expect(host.textContent).toContain('visible-meta')
    expect(host.textContent).toContain('visible-tokenizer')
    expect(host.textContent).toContain('17')
    expect(host.textContent).not.toContain('hidden-api-key')
    expect(host.textContent).not.toContain('hidden-token')
    expect(host.textContent).not.toContain('hidden-cookie')
    expect(host.textContent).not.toContain('hidden-refresh')
    expect(host.textContent).not.toContain('hidden-client-secret')
    expect(host.textContent).not.toContain('hidden-private-key')
    expect(host.textContent).not.toContain('hidden-x-api-key')
    expect(host.textContent).not.toContain('hidden-client-credential')
    expect(host.textContent).not.toContain('relation-api-key')
    expect(host.textContent).not.toContain('relation-token')
    expect(host.textContent).not.toContain('relation-password')
    expect(host.textContent).not.toContain('relation-credential')
    expect(host.textContent).not.toContain('relation-secret')
  })
})
