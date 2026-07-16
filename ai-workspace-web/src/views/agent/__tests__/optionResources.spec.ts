import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createOptionResourcePresenter } from '../optionResources'

describe('createOptionResourcePresenter', () => {
  it.each([
    ['model', '模型加载失败'],
    ['tool', '工具加载失败'],
    ['mcp', 'MCP 加载失败']
  ] as const)('keeps %s state and retry independent', async (kind, message) => {
    const loaders = {
      model: { loading: ref(false), error: ref(''), load: vi.fn() },
      tool: { loading: ref(false), error: ref(''), load: vi.fn() },
      mcp: { loading: ref(false), error: ref(''), load: vi.fn() }
    }
    loaders[kind].loading.value = true
    loaders[kind].error.value = 'boom'
    const presenter = createOptionResourcePresenter(loaders)

    expect(presenter[kind].loading.value).toBe(true)
    expect(presenter[kind].errorMessage.value).toBe(message)
    await presenter[kind].retry()
    expect(loaders[kind].load).toHaveBeenCalledOnce()
    for (const other of ['model', 'tool', 'mcp'] as const) {
      if (other !== kind) expect(loaders[other].load).not.toHaveBeenCalled()
    }
  })
})
