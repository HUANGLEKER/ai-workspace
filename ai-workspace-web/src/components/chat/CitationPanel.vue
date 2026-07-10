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
      <CollapsibleContent class="mt-1 max-h-[200px] overflow-y-auto whitespace-pre-wrap rounded-xl bg-canvas px-3 py-2 text-sm leading-relaxed text-ink-muted">
        <div v-if="src.quote" class="mb-2 border-l-2 border-primary pl-2 text-ink">{{ src.quote }}</div>
        <div v-if="src.entities?.length" class="mb-2 flex flex-wrap gap-1"><AppTag v-for="entity in src.entities.slice(0, 6)" :key="entity" variant="info">{{ entity }}</AppTag></div>{{ src.content }}
      </CollapsibleContent>
    </CollapsibleRoot>
  </div>
</template>

<script setup lang="ts">
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'radix-vue'
import { ChevronDown, FileText } from 'lucide-vue-next'
import { AppTag } from '@/components/ui'
import type { RagSource } from '@/types'

defineProps<{ sources: RagSource[] }>()
function citationLabel(src: RagSource) {
  return [src.page_no != null ? `p.${src.page_no}` : '', src.sheet_name || '', src.start_offset != null && src.end_offset != null ? `${src.start_offset}-${src.end_offset}` : ''].filter(Boolean).join(' · ')
}
</script>
