<template><CitationPanel :sources="sources" /></template>

<script setup lang="ts">
/**
 * RAG 引用来源卡片列表：被消息气泡（ChatMessageItem）与流式 live 气泡（ChatMessageList）
 * 复用，避免来源渲染逻辑分叉。命中来源（cited）高亮为绿色。
 */
import CitationPanel from './CitationPanel.vue'
import type { RagSource } from '@/types'

defineProps<{ sources: RagSource[] }>()

</script>
