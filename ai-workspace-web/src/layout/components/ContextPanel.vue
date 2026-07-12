<template>
  <Teleport v-if="teleported" to="body">
    <div v-if="open" class="fixed inset-0 z-[7100] flex justify-end">
      <button data-context-panel-backdrop class="absolute inset-0 bg-zinc-950/40" :aria-label="`关闭${title}`" @click="emit('close')" />
      <section
        ref="panel"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        tabindex="-1"
        class="relative z-[7101] flex h-full max-w-full flex-col border-l border-line bg-surface-raised shadow-xl outline-none transition-transform focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        :class="mode === 'drawer' ? 'w-full translate-x-0' : panelWidth"
        @keydown="handleKeydown"
      >
        <PanelHeader />
        <div class="min-h-0 flex-1 overflow-y-auto p-4"><slot /></div>
      </section>
    </div>
  </Teleport>

  <section
    v-else-if="open"
    ref="panel"
    role="complementary"
    :aria-label="title"
    class="flex h-full shrink-0 flex-col border-l border-line bg-surface-raised outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    :class="panelWidth"
    @keydown="handleKeydown"
  >
    <PanelHeader />
    <div class="min-h-0 flex-1 overflow-y-auto p-4"><slot /></div>
  </section>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Pin, PinOff, X } from 'lucide-vue-next'
import { appShell } from '@/styles/design'

type PanelMode = 'overlay' | 'pinned' | 'drawer'

const props = withDefaults(defineProps<{ open: boolean; title: string; mode?: PanelMode }>(), { mode: 'overlay' })
const emit = defineEmits<{ close: []; pinChange: [value: boolean] }>()
const panel = ref<HTMLElement>()
const previousFocus = ref<HTMLElement | null>(null)
const teleported = computed(() => props.mode !== 'pinned')
const panelWidth = appShell.contextPanel.desktop
const focusableSelector = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const focusable = () => Array.from(panel.value?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])

watch(() => props.open, async (open, wasOpen) => {
  if (open) {
    previousFocus.value = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    ;(focusable()[0] ?? panel.value)?.focus()
  } else if (wasOpen) {
    previousFocus.value?.focus()
    previousFocus.value = null
  }
}, { immediate: true })

onBeforeUnmount(() => previousFocus.value?.focus())

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    emit('close')
    return
  }
  if (event.key !== 'Tab' || props.mode === 'pinned') return
  const items = focusable()
  if (!items.length) {
    event.preventDefault()
    panel.value?.focus()
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

const PanelHeader = defineComponent({
  setup: () => () => h('header', { class: 'flex min-h-14 items-center gap-2 border-b border-line px-4' }, [
    h('h2', { class: 'min-w-0 flex-1 truncate text-sm font-semibold text-ink' }, props.title),
    props.mode !== 'drawer' ? h('button', {
      type: 'button',
      class: 'rounded-control p-2 text-ink-muted hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
      'aria-label': `${props.mode === 'pinned' ? '取消固定' : '固定'}${props.title}`,
      title: props.mode === 'pinned' ? '取消固定' : '固定',
      onClick: () => emit('pinChange', props.mode === 'overlay')
    }, [h(props.mode === 'pinned' ? PinOff : Pin, { class: 'h-4 w-4' })]) : null,
    h('button', {
      type: 'button',
      class: 'rounded-control p-2 text-ink-muted hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
      'aria-label': `关闭${props.title}`,
      title: '关闭',
      onClick: () => emit('close')
    }, [h(X, { class: 'h-4 w-4' })])
  ])
})
</script>
