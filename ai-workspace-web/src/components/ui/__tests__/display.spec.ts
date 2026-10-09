import { describe, expect, it } from 'vitest'
import { formatCost, formatJson, normalizeTimelineStep } from '../display'

describe('display helpers', () => {
  it('formats cost with optional token usage', () => {
    expect(formatCost(null, null)).toBe('未采集')
    expect(formatCost(0.0123, 42)).toBe('USD 0.012300 · 42 Token')
  })

  it('formats JSON and preserves invalid text', () => {
    expect(formatJson('{"ok":true}')).toContain('\n  "ok": true\n')
    expect(formatJson('not-json')).toBe('not-json')
  })

  it('normalizes agent and workflow steps for a shared timeline', () => {
    expect(normalizeTimelineStep({ stepNo: 3, stepType: 'review', status: 'FAILED', errorMsg: 'timeout', latencyMs: 20 }))
      .toEqual({ id: 3, label: 'review', status: 'FAILED', error: 'timeout', latencyMs: 20, output: undefined })
  })
})
