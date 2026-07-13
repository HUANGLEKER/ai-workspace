<template>
  <section class="flex min-h-full flex-col" :class="variantClass">
    <!--
      页面外壳：纯语义容器，仅负责 max-width / gap / 纵向 flex 布局。
      滚动与外边距由 layout/index.vue 的 <main> 统一负责（非 fullPage 页 overflow-y-auto + p-6），
      此处不再自带 padding / overflow，避免「双层滚动 / 双层 padding」。
      ⚠️ 注释必须放在根元素内部：根元素前的注释会让组件编译成多根 fragment，
         被 layout 的 <transition> 包裹时切换路由会渲染空白（dev 模式）。
    -->
    <div class="mx-auto flex w-full flex-1 flex-col" :class="[maxWidthClass, gapClass, densityClass]">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { pageWidths } from '@/styles/design'

const props = withDefaults(
  defineProps<{
    maxWidth?: 'full' | 'wide' | 'content'
    gap?: 'sm' | 'md' | 'lg'
    variant?: 'standard' | 'split' | 'immersive'
    density?: 'compact' | 'comfortable'
  }>(),
  {
    maxWidth: 'wide',
    gap: 'md',
    variant: 'standard'
  }
)

const maxWidthClass = computed(
  () =>
    ({
      full: pageWidths.full,
      wide: pageWidths.wide,
      content: pageWidths.content
    })[props.maxWidth]
)

const gapClass = computed(
  () =>
    ({
      sm: 'gap-4',
      md: 'gap-5',
      lg: 'gap-7'
    })[props.gap]
)

const variantClass = computed(
  () =>
    ({
      standard: 'bg-transparent',
      split: 'bg-surface-subtle',
      immersive: 'bg-surface'
    })[props.variant]
)

const densityClass = computed(
  () => {
    if (!props.density) return ''
    return ({
      compact: 'py-3',
      comfortable: 'py-6'
    })[props.density]
  }
)
</script>
