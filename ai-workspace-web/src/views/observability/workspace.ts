import { ref } from 'vue'
import type { ModelPriceInput } from '@/api/observability'

const message = (cause: unknown) => cause instanceof Error ? cause.message : '加载失败，请重试'

export function localDateKey(value = new Date()) {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function createLatestResource<T>() {
  const loading = ref(false)
  const error = ref('')
  let generation = 0
  return {
    loading,
    error,
    async run(load: () => Promise<T>, commit: (value: T) => void) {
      const current = ++generation
      loading.value = true
      error.value = ''
      try {
        const value = await load()
        if (current === generation) commit(value)
      } catch (cause) {
        if (current === generation) error.value = message(cause)
      } finally {
        if (current === generation) loading.value = false
      }
    },
    invalidate() { generation += 1; loading.value = false },
  }
}

export function createMonitorRefresh<M, H>() {
  const machine = ref<M | null>(null)
  const health = ref<H | null>(null)
  const machineError = ref('')
  const healthError = ref('')
  const loading = ref(false)
  let generation = 0
  let machineGeneration = 0
  let healthGeneration = 0
  let active = false
  const refreshMachine = async (load: () => Promise<M>) => {
    const current = ++machineGeneration
    try {
      const value = await load()
      if (current === machineGeneration) { machine.value = value; machineError.value = '' }
    } catch (cause) {
      if (current === machineGeneration) machineError.value = message(cause)
    }
  }
  const refreshHealth = async (load: () => Promise<H>) => {
    const current = ++healthGeneration
    try {
      const value = await load()
      if (current === healthGeneration) { health.value = value; healthError.value = '' }
    } catch (cause) {
      if (current === healthGeneration) healthError.value = message(cause)
    }
  }
  return {
    machine, health, machineError, healthError, loading, refreshMachine, refreshHealth,
    async refresh(loadMachine: () => Promise<M>, loadHealth: () => Promise<H>) {
      if (active) return false
      active = true
      loading.value = true
      const current = generation
      await Promise.all([refreshMachine(loadMachine), refreshHealth(loadHealth)])
      if (current === generation) {
        loading.value = false
      }
      active = false
      return true
    },
    invalidate() { generation += 1; machineGeneration += 1; healthGeneration += 1; active = false; loading.value = false },
  }
}

export function toModelPricePayload(value: ModelPriceInput): ModelPriceInput {
  return {
    provider: value.provider.trim(),
    modelName: value.modelName.trim(),
    inputPricePer1k: Number(value.inputPricePer1k),
    outputPricePer1k: Number(value.outputPricePer1k),
    currency: value.currency?.trim().toUpperCase() || 'USD',
  }
}

// RFC3339 boundaries preserve the user's local day, including DST transitions.
export function localDateRange(from: string, to: string) {
  const boundary = (value: string, nextDay: boolean) => {
    if (!value) return ''
    const [year, month, day] = value.split('-').map(Number)
    return new Date(year!, month! - 1, day! + (nextDay ? 1 : 0)).toISOString()
  }
  return { from: boundary(from, false), to: boundary(to, true) }
}
