import { ref } from 'vue'

export function createResourceLoader<T>(request: () => Promise<T>, initial: T) {
  const data = ref<T>(initial)
  const loading = ref(false)
  const error = ref('')
  let sequence = 0

  async function load() {
    const current = ++sequence
    loading.value = true
    error.value = ''
    try {
      const result = await request()
      if (current === sequence) data.value = result as T
    } catch (cause) {
      if (current === sequence) error.value = cause instanceof Error ? cause.message : '加载失败'
    } finally {
      if (current === sequence) loading.value = false
    }
  }

  return { data, loading, error, load }
}
