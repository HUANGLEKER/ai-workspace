import { createApp, h } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import ConversationHeader from '../ConversationHeader.vue'

const apps: Array<ReturnType<typeof createApp>> = []

afterEach(() => {
  apps.splice(0).forEach((app) => app.unmount())
  document.body.innerHTML = ''
})

describe('ConversationHeader inspector events', () => {
  it('emits semantic events for every available context entry', () => {
    const opened: string[] = []
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(ConversationHeader, {
        title: '问答', scopeLabel: '产品知识库', showRetrieval: true, showCitation: true,
        showArtifact: true, showMemory: true,
        onOpenRetrieval: () => opened.push('retrieval'), onOpenCitation: () => opened.push('citation'),
        onOpenArtifact: () => opened.push('artifact'), onOpenMemory: () => opened.push('memory')
      })
    })
    app.mount(host)
    apps.push(app)

    for (const label of ['检索设置', '引用', 'Artifact', 'Memory']) {
      ;(Array.from(host.querySelectorAll('button')).find((button) => button.textContent === label) as HTMLElement).click()
    }
    expect(opened).toEqual(['retrieval', 'citation', 'artifact', 'memory'])
  })
})
