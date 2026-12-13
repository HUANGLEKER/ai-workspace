import { createApp, h, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
})
import { branchError } from '../branches'
import WorkflowCanvas from '../WorkflowCanvas.vue'

// Exercise the editor's actual load, toolbar and v-model round trip without a layout engine.
vi.mock('@vue-flow/core', () => ({ VueFlow: { render: () => null } }))
vi.mock('@vue-flow/background', () => ({ Background: { render: () => null } }))

it('keeps branch routing and generates distinct node IDs after editing a saved workflow', async () => {
  const edges = [
    { source: 'condition_1', target: 'llm_4', sourceHandle: 'true', targetHandle: 'in', data: { branch: 'yes' } },
    { source: 'condition_1', target: 'end', label: 'false', branch: 'no', condition: false, case: 0 }
  ]
  const definition = ref(JSON.stringify({
    nodes: [{ id: 'condition_1', type: 'condition' }, { id: 'llm_4', type: 'llm' }, { id: 'end', type: 'end' }],
    edges
  }))
  const host = document.createElement('div')
  const app = createApp({ render: () => h(WorkflowCanvas, {
    modelValue: definition.value,
    'onUpdate:modelValue': (value: string) => { definition.value = value }
  }) })
  app.mount(host)
  try {
    await nextTick()
    const add = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('LLM'))
    expect(add).toBeDefined()
    add!.click()
    await nextTick()
    add!.click()
    await nextTick()
    const saved = JSON.parse(definition.value)
    expect(saved.edges).toEqual(edges)
    expect(saved.nodes.map((node: { id: string }) => node.id)).toEqual(['condition_1', 'llm_4', 'end', 'llm_5', 'llm_6'])
  } finally {
    app.unmount()
  }
})

it('accepts false and 0 as switch values and rejects duplicate defaults', () => {
  const graph = {
    nodes: [{ id: 's', type: 'switch' }, { id: 'end', type: 'end' }],
    edges: [false, 0, '*'].map(branch => ({ source: 's', target: 'end', branch }))
  }
  expect(branchError(JSON.stringify(graph))).toBeUndefined()
  graph.edges.push({ source: 's', target: 'end', branch: 'else' })
  expect(branchError(JSON.stringify(graph))).toBeTruthy()
})
