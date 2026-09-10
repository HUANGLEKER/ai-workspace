<template>
  <section class="flex flex-1 flex-col items-center justify-center px-6 text-center">
    <div class="mb-6 grid h-14 w-14 place-items-center rounded-2xl bg-primary shadow-lg shadow-primary/20 text-xl font-bold text-primary-fg">A</div>
    <h2 class="text-3xl font-bold tracking-tight text-zinc-800 dark:text-zinc-100">今天想一起完成什么？</h2>
    <p class="mt-3 max-w-md text-base text-zinc-500 dark:text-zinc-400">选择一个起点，或直接描述你的任务。</p>
    <div class="mt-10 grid w-full max-w-3xl gap-4 sm:grid-cols-3">
      <button v-for="item in prompts" :key="item.title" class="group relative flex flex-col items-start overflow-hidden rounded-2xl border border-line bg-surface p-5 text-left shadow-sm transition-all duration-200 hover:-translate-y-1 hover:border-primary/50 hover:shadow-md" @click="$emit('prompt', item.prompt)">
        <div class="mb-4 inline-flex rounded-lg p-2.5" :class="item.bg"><component :is="item.icon" class="h-5 w-5" :class="item.color" /></div>
        <b class="block text-base font-medium text-ink transition-colors group-hover:text-primary">{{ item.title }}</b>
        <span class="mt-1.5 block text-sm text-zinc-500 dark:text-zinc-400">{{ item.description }}</span>
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Code2, FileText, Database } from 'lucide-vue-next'
defineEmits<{ prompt: [value: string] }>()
const prompts = [
  { title: '写代码', description: '规划接口与测试', prompt: '帮我规划这个功能的接口与测试。', icon: Code2, color: 'text-blue-500 dark:text-blue-400', bg: 'bg-blue-500/10' },
  { title: '总结文档', description: '提取关键结论', prompt: '请总结这份文档的关键结论。', icon: FileText, color: 'text-emerald-500 dark:text-emerald-400', bg: 'bg-emerald-500/10' },
  { title: 'RAG 问答', description: '基于知识库回答', prompt: '基于当前知识库回答我的问题。', icon: Database, color: 'text-purple-500 dark:text-purple-400', bg: 'bg-purple-500/10' }
]
</script>
