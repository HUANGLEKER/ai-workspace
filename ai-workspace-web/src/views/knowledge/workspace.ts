import type { RouteLocationRaw } from 'vue-router'

export type DocumentStatusTone = 'info' | 'warning' | 'success' | 'danger' | 'neutral'

const documentStatuses: Record<string, { label: string; tone: DocumentStatusTone; retryable: boolean }> = {
  PENDING: { label: '等待处理', tone: 'info', retryable: false },
  PROCESSING: { label: '处理中', tone: 'warning', retryable: false },
  DONE: { label: '已完成', tone: 'success', retryable: false },
  FAILED: { label: '处理失败', tone: 'danger', retryable: true }
}

export function mapDocumentStatus(status?: string | null) {
  return documentStatuses[status || ''] || { label: '未知状态', tone: 'neutral' as const, retryable: false }
}

export function summarizeDocumentStatuses(documents: Array<{ status?: string | null }>) {
  const ready = documents.filter((document) => document.status === 'DONE').length
  const failed = documents.filter((document) => document.status === 'FAILED').length
  const processing = documents.filter((document) => document.status === 'PENDING' || document.status === 'PROCESSING').length
  return { total: documents.length, ready, processing, failed, progress: documents.length ? Math.round(ready / documents.length * 100) : 0 }
}

export function resolveKnowledgeDocumentTarget(kb: { id: number; kbName: string }): RouteLocationRaw {
  return { path: '/knowledge/document', query: { kbId: String(kb.id), kbName: kb.kbName } }
}

export function getKnowledgeBaseSelectionLabel(kbName: string) {
  return `选择${kbName}并查看文档`
}

export const KNOWLEDGE_REBUILD_CONFIRMATION = {
  title: '重建全部文档',
  message: '将重新处理当前知识库的所有文档，可能耗时较长，确认继续？',
  confirmText: '确认重建全部'
} as const

const supportedDocumentExtension = /\.(pdf|txt|md|doc|docx|xls|xlsx|png|jpg|jpeg|bmp|tif|tiff|webp)$/i

export function hasSupportedDocumentExtension(fileName: string) {
  return supportedDocumentExtension.test(fileName)
}

export function isSupportedKnowledgeUpload(file: Pick<File, 'name' | 'type'>) {
  return hasSupportedDocumentExtension(file.name)
}
