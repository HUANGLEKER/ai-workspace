import { reactive } from 'vue'

export type EvaluationChannel = 'datasets' | 'cases' | 'experiments' | 'report' | 'compare'
export type EvaluationTicket = { channel: EvaluationChannel; generation: number; context?: string | number }

export function createEvaluationWorkspace() {
  const generations = new Map<EvaluationChannel, number>()
  const mutations = reactive(new Set<string>())
  let disposed = false

  function begin(channel: EvaluationChannel, context?: string | number): EvaluationTicket {
    const generation = (generations.get(channel) || 0) + 1
    generations.set(channel, generation)
    return { channel, generation, context }
  }
  function isCurrent(ticket: EvaluationTicket) {
    return !disposed && generations.get(ticket.channel) === ticket.generation
  }
  function dispose() { disposed = true; generations.clear() }
  function isAlive() { return !disposed }
  function isSubmitting(key: string) { return mutations.has(key) }
  function runMutation<T>(key: string, action: () => Promise<T>): Promise<T> | null {
    if (mutations.has(key)) return null
    mutations.add(key)
    return action().finally(() => mutations.delete(key))
  }
  return { begin, isCurrent, dispose, isAlive, isSubmitting, runMutation }
}

const optional = (value: string | undefined) => value?.trim() || undefined
export function datasetPayload(data: { name: string; datasetType: string; description?: string }) {
  return { name: data.name.trim(), datasetType: data.datasetType, description: optional(data.description) }
}
export function casePayload(data: { datasetId: number; input: string; expectedOutput?: string; referenceAnswer?: string; tags?: string }) {
  return { datasetId: data.datasetId, input: data.input.trim(), expectedOutput: optional(data.expectedOutput), referenceAnswer: optional(data.referenceAnswer), tags: optional(data.tags) }
}
export function experimentPayload(data: { datasetId: number; targetType: string; targetId: number; config?: string }) {
  return { datasetId: data.datasetId, targetType: data.targetType, targetId: data.targetId, config: optional(data.config) }
}
