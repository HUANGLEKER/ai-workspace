<template>
  <div class="flex flex-1 overflow-hidden bg-surface">
    <!--
      对话/问答页通用外壳：左侧可折叠会话侧栏 + 右侧主区域。
      Chat 与 RAG 共用，消除两页重复的两栏骨架与折叠逻辑。
      - sidebar-header 插槽：新建按钮（RAG 额外放知识库选择器）
      - sidebar-list  插槽：会话列表（通常用 <ConversationList>）
      - 默认插槽：主区域（空态 / 标题栏 / 消息流）
      折叠态由本组件内部持有，并通过插槽作用域 `collapsed` 暴露给上述两个具名插槽。
      ⚠️ 注释必须放在根元素内部：根元素前的注释会让组件编译成多根 fragment，
         被 layout 的 <transition> 包裹时切换路由会渲染空白（dev 模式）。
    -->
    <!-- 会话列表侧边栏 -->
    <div
      class="relative hidden shrink-0 flex-col border-r border-line bg-surface-sunken transition-all duration-200 ease-out md:flex"
      :class="collapsed ? 'w-[76px]' : 'w-[300px]'"
    >
      <div class="flex flex-col gap-2 border-b border-line p-4">
        <slot name="sidebar-header" :collapsed="collapsed" />
      </div>

      <div class="relative flex-1 overflow-y-auto p-3">
        <slot name="sidebar-list" :collapsed="collapsed" />
      </div>

      <div class="border-t border-line/60 p-3">
        <button
          v-if="collapsed"
          class="group flex w-full items-center justify-center rounded-control py-2 text-ink-muted transition-all duration-200 hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-95"
          aria-label="展开会话列表"
          title="展开会话列表"
          @click="collapsed = false"
        >
          <PanelLeftOpen class="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-ink" />
        </button>
        <button
          v-else
          class="group flex w-full items-center justify-between rounded-control px-3 py-2 text-ink-muted transition-all duration-200 hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-[0.99]"
          aria-label="收起会话列表"
          title="收起会话列表"
          @click="collapsed = true"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <PanelLeftClose class="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 group-hover:-translate-x-0.5 group-hover:text-ink" />
            <span class="truncate text-sm font-normal">收起侧栏</span>
          </div>
        </button>
      </div>
    </div>

    <!-- 主区域 -->
    <div class="flex flex-1 flex-col overflow-hidden">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'

const collapsed = ref(false)
</script>
