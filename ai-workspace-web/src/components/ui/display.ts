export interface TimelineStep {
  id: string | number
  label: string
  status: string
  output?: unknown
  error?: string
  latencyMs?: number
}

export function formatCost(cost: number | null = 0, totalTokens?: number | null, currency = 'USD') {
  if (cost === null) return '未采集'
  const tokenLabel = totalTokens == null ? '' : ` · ${totalTokens} Token`
  return `${currency} ${Number(cost || 0).toFixed(6)}${tokenLabel}`
}

export function formatJson(value: unknown) {
  if (typeof value !== 'string') return JSON.stringify(value, null, 2)
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

export function normalizeTimelineStep(step: Record<string, unknown>): TimelineStep {
  return {
    id: (step.id ?? step.stepNo ?? step.nodeId ?? 'step') as string | number,
    label: String(step.stepType ?? step.nodeType ?? step.type ?? 'step'),
    status: String(step.status ?? 'UNKNOWN'),
    error: (step.errorMsg ?? step.error) as string | undefined,
    latencyMs: step.latencyMs as number | undefined,
    output: step.output
  }
}
