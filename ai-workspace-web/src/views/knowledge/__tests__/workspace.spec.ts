import { describe, expect, it } from 'vitest'
import {
  KNOWLEDGE_REBUILD_CONFIRMATION,
  getKnowledgeBaseSelectionLabel,
  hasSupportedDocumentExtension,
  isSupportedKnowledgeUpload,
  mapDocumentStatus,
  resolveKnowledgeDocumentTarget,
  summarizeDocumentStatuses
} from '../workspace'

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

  it('describes selection as an explicit accessible document action', () => {
    expect(getKnowledgeBaseSelectionLabel('产品知识库')).toBe('选择产品知识库并查看文档')
  })

  it('states that rebuild is a confirmed whole-knowledge-base operation', () => {
    expect(KNOWLEDGE_REBUILD_CONFIRMATION.title).toBe('重建全部文档')
    expect(KNOWLEDGE_REBUILD_CONFIRMATION.message).toContain('所有文档')
    expect(KNOWLEDGE_REBUILD_CONFIRMATION.message).toContain('重新处理')
    expect(KNOWLEDGE_REBUILD_CONFIRMATION.confirmText).toBe('确认重建全部')
  })

  it.each(['file.pdf', 'file.txt', 'file.md', 'file.doc', 'file.docx', 'file.xls', 'file.xlsx', 'file.png', 'file.jpg', 'file.jpeg', 'file.bmp', 'file.tif', 'file.tiff', 'file.webp'])('accepts contract extension %s when MIME is empty', (fileName) => {
    expect(hasSupportedDocumentExtension(fileName)).toBe(true)
  })

  it('rejects a suffix that only ends with a supported extension fragment', () => {
    expect(hasSupportedDocumentExtension('file.pdf.exe')).toBe(false)
  })

  it('rejects a disallowed extension even when MIME claims PDF', () => {
    expect(isSupportedKnowledgeUpload({ name: 'file.exe', type: 'application/pdf' })).toBe(false)
  })

  it.each(['pdf', 'txt', 'md', 'doc', 'docx', 'xls', 'xlsx', 'png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff', 'webp'])('accepts .%s with empty MIME', (extension) => {
    expect(isSupportedKnowledgeUpload({ name: `file.${extension}`, type: '' })).toBe(true)
  })
})
