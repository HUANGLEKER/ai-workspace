import { describe, expect, it } from 'vitest'
import {
  nodeSupportsMaxRetries,
  parseWorkflowDefinition,
  serializeWorkflowDefinition,
} from '../workflowDefinition'

describe('workflowDefinition round-trip and safety', () => {
  it('maps legacy handles onto rendered condition ports', () => {
    const parsed = parseWorkflowDefinition(
      JSON.stringify({
        nodes: [{ id: 'c', type: 'condition' }],
        edges: ['yes', 'no', 'else'].map((sourceHandle) => ({
          source: 'c',
          target: sourceHandle,
          sourceHandle,
        })),
      }),
    )
    expect(parsed.edges.map((e) => e.sourceHandle)).toEqual(['true', 'false', 'default'])
  })
  it('preserves condition branches, sourceHandle, and data across parse and serialize', () => {
    const raw = JSON.stringify({
      nodes: [
        { id: 'c1', type: 'condition', data: { expression: 'input != ""' } },
        { id: 'yes', type: 'transform', data: { template: 'yes' } },
        { id: 'no', type: 'transform', data: { template: 'no' } },
      ],
      edges: [
        { id: 'e1', source: 'c1', target: 'yes', branch: 'true' },
        { id: 'e2', source: 'c1', target: 'no', data: { condition: 'false' } },
      ],
    })
    const parsed = parseWorkflowDefinition(raw)
    expect(parsed.parseError).toBeUndefined()
    expect(parsed.edges[0].sourceHandle).toBe('true')
    expect(parsed.edges[1].sourceHandle).toBe('false')

    const serialized = JSON.parse(serializeWorkflowDefinition(parsed.nodes, parsed.edges)) as {
      edges: Array<{ branch?: string; sourceHandle?: string; data?: { branch?: string } }>
    }
    expect(serialized.edges[0].branch).toBe('true')
    expect(serialized.edges[0].sourceHandle).toBe('true')
    expect(serialized.edges[0].data?.branch).toBe('true')
    expect(serialized.edges[1].branch).toBe('false')
    expect(serialized.edges[1].sourceHandle).toBe('false')
  })

  it('reports parseError for corrupt definitions instead of silently clearing them', () => {
    const parsed = parseWorkflowDefinition('{broken-json')
    expect(parsed.parseError).toBeTruthy()
    expect(parsed.nodes).toEqual([])
    expect(parsed.edges).toEqual([])
  })

  it('only enables maxRetries for safe retryable node types', () => {
    expect(nodeSupportsMaxRetries('llm', {})).toBe(true)
    expect(nodeSupportsMaxRetries('code', {})).toBe(true)
    expect(nodeSupportsMaxRetries('http', { method: 'GET' })).toBe(true)
    expect(nodeSupportsMaxRetries('http', { method: 'POST', idempotent: true })).toBe(true)
    expect(nodeSupportsMaxRetries('http', { method: 'POST' })).toBe(false)
    expect(nodeSupportsMaxRetries('agent', {})).toBe(false)
    expect(nodeSupportsMaxRetries('condition', {})).toBe(false)
    expect(nodeSupportsMaxRetries('approval', {})).toBe(false)
    expect(nodeSupportsMaxRetries('start', {})).toBe(false)
  })
})
