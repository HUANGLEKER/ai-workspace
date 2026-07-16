import { computed, type Ref } from 'vue'

type Loader = { loading: Ref<boolean>; error: Ref<string>; load: () => Promise<unknown> | unknown }

export function createOptionResourcePresenter(loaders: Record<'model' | 'tool' | 'mcp', Loader>) {
  const resource = (kind: keyof typeof loaders, label: string) => ({
    loading: computed(() => loaders[kind].loading.value),
    errorMessage: computed(() => loaders[kind].error.value ? `${label}加载失败` : ''),
    retry: () => loaders[kind].load()
  })
  return {
    model: resource('model', '模型'),
    tool: resource('tool', '工具'),
    mcp: resource('mcp', 'MCP ')
  }
}
