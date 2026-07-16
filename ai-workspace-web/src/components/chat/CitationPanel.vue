<template>
  <div v-if="sources.length" class="mt-1 w-full max-w-full border-t border-dashed border-line pt-2.5">
    <div class="mb-1.5 flex items-center gap-1.5 text-xs text-ink-muted"><FileText class="h-3.5 w-3.5" />引用来源（{{ sources.length }}）</div>
    <CollapsibleRoot v-for="(src, index) in sources" :key="index" class="mb-1 last:mb-0">
      <CollapsibleTrigger class="flex w-full items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-left text-sm text-ink transition-all duration-200 ease-out hover:bg-canvas [&[data-state=open]>svg]:rotate-180">
        <span class="shrink-0 text-xs text-ink-muted">[{{ index + 1 }}]</span><span class="flex-1 truncate">{{ src.file_name || '未知文档' }}</span>
        <AppTag v-if="citationLabel(src)" variant="info">{{ citationLabel(src) }}</AppTag>
        <AppTag v-if="src.source_kind === 'table'" variant="warning">表格</AppTag><AppTag v-if="src.source_kind === 'ocr'" variant="info">OCR</AppTag>
        <ChevronDown class="h-4 w-4 shrink-0 text-ink-muted transition-all duration-200 ease-out" />
      </CollapsibleTrigger>
      <CollapsibleContent force-mount class="mt-1 max-h-[200px] overflow-y-auto whitespace-pre-wrap rounded-xl bg-canvas px-3 py-2 text-sm leading-relaxed text-ink-muted data-[state=closed]:hidden">
        <div class="mb-2 flex flex-wrap gap-1"><AppTag v-if="src.section_title" variant="info">{{ src.section_title }}</AppTag><AppTag v-if="src.cited" variant="success">已引用</AppTag><AppTag v-if="src.score != null" variant="default">Score {{ src.score }}</AppTag><AppTag v-if="src.rerank_score != null" variant="default">Rerank {{ src.rerank_score }}</AppTag><AppTag v-if="src.token_count != null" variant="default">{{ src.token_count }} tokens</AppTag></div>
        <div v-if="src.quote" class="mb-2 border-l-2 border-primary pl-2 text-ink">{{ src.quote }}</div>
        <div v-if="src.entities?.length" class="mb-2 flex flex-wrap gap-1"><template v-for="(entity, entityIndex) in sanitizedEntities(src)" :key="entityIndex"><AppTag v-if="typeof entity === 'string'" variant="info">{{ entity }}</AppTag><JsonViewer v-else :value="entity" /></template></div>
        <div class="mb-2">{{ src.content }}</div>
        <details v-if="src.relations?.length" class="mb-2"><summary class="cursor-pointer">实体关系（{{ src.relations.length }}）</summary><JsonViewer :value="sanitizedRelations(src)" /></details>
        <details v-if="extraMetadata(src)" class="mb-2"><summary class="cursor-pointer">更多元数据</summary><JsonViewer :value="extraMetadata(src)" /></details>
      </CollapsibleContent>
    </CollapsibleRoot>
  </div>
</template>

<script setup lang="ts">
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'radix-vue'
import { ChevronDown, FileText } from 'lucide-vue-next'
import { AppTag, JsonViewer } from '@/components/ui'
import type { RagSource } from '@/types'

defineProps<{ sources: RagSource[] }>()
function citationLabel(src: RagSource) {
  return [src.page_no != null ? `p.${src.page_no}` : '', src.sheet_name || '', src.start_offset != null && src.end_offset != null ? `${src.start_offset}-${src.end_offset}` : ''].filter(Boolean).join(' · ')
}
const known = new Set(['document_id', 'file_name', 'content', 'score', 'chunk_id', 'page_no', 'sheet_name', 'section_title', 'start_offset', 'end_offset', 'token_count', 'quote', 'source_kind', 'entities', 'relations', 'rerank_score', 'cited'])
const safeMetadataKeys = new Set(['tokencount'])
const sensitiveKeySuffixes = ['apikey', 'token', 'password', 'secret', 'authorization', 'cookie', 'credential', 'credentials', 'privatekey', 'encryptionkey', 'clientkey']
function isSensitiveMetadataKey(key: string) {
  const normalized = key.replace(/[-_]/g, '').toLowerCase()
  if (safeMetadataKeys.has(normalized)) return false
  return sensitiveKeySuffixes.some((suffix) => normalized === suffix || normalized.endsWith(suffix))
}
function sanitizeMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeMetadata)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !isSensitiveMetadataKey(key))
    .map(([key, nested]) => [key, sanitizeMetadata(nested)]))
}
function sanitizedRelations(src: RagSource) {
  return sanitizeMetadata(src.relations) as Array<Record<string, unknown>>
}
function sanitizedEntities(src: RagSource) {
  return sanitizeMetadata(src.entities) as unknown[]
}
function extraMetadata(src: RagSource) {
  const entries = Object.entries(src as unknown as Record<string, unknown>).filter(([key]) => !known.has(key))
  return entries.length ? sanitizeMetadata(Object.fromEntries(entries)) : null
}
</script>
