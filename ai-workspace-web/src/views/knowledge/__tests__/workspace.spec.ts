import { describe, expect, it } from 'vitest'
import { mapDocumentStatus, resolveKnowledgeDocumentTarget, summarizeDocumentStatuses } from '../workspace'

describe('knowledge workspace helpers', () => {
  it.each([
    ['PENDING', { label: '等待处理', tone: 'info', retryable: false }],
    ['PROCESSING', { label: '处理中', tone: 'warning', retryable: false }],
    ['DONE', { label: '已完成', tone: 'success', retryable: false }],
    ['FAILED', { label: '处理失败', tone: 'danger', retryable: true }],
    ['ARCHIVED', { label: '未知状态', tone: 'neutral', retryable: false }]
  ] as const)('maps %s without leaking backend values', (status, expected) => {
    expect(mapDocumentStatus(status)).toEqual(expected)
  })

  it('summarizes processing progress and failures', () => {
    expect(summarizeDocumentStatuses([
      { status: 'DONE' },
      { status: 'PROCESSING' },
      { status: 'FAILED' },
      { status: 'PENDING' }
    ])).toEqual({ total: 4, ready: 1, processing: 2, failed: 1, progress: 25 })
  })

  it('builds the trusted document workspace route from the selected knowledge base', () => {
    expect(resolveKnowledgeDocumentTarget({ id: 42, kbName: '产品知识库' })).toEqual({
      path: '/knowledge/document',
      query: { kbId: '42', kbName: '产品知识库' }
    })
  })
})
