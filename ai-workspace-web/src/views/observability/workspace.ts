import { ref } from 'vue'
import type { ModelPriceInput } from '@/api/observability'

const message = (cause: unknown) => cause instanceof Error ? cause.message : '加载失败，请重试'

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
  let active = false
  return {
    machine, health, machineError, healthError, loading,
    async refresh(loadMachine: () => Promise<M>, loadHealth: () => Promise<H>) {
      if (active) return false
      active = true
      loading.value = true
      const current = generation
      const [machineResult, healthResult] = await Promise.allSettled([loadMachine(), loadHealth()])
      if (current === generation) {
        if (machineResult.status === 'fulfilled') { machine.value = machineResult.value; machineError.value = '' }
        else machineError.value = message(machineResult.reason)
        if (healthResult.status === 'fulfilled') { health.value = healthResult.value; healthError.value = '' }
        else healthError.value = message(healthResult.reason)
        loading.value = false
      }
      active = false
      return true
    },
    invalidate() { generation += 1; active = false; loading.value = false },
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
