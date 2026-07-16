<template>
  <Teleport v-if="teleported" to="body">
    <div v-if="open" class="fixed inset-0 z-[7100] flex justify-end">
      <div data-context-panel-backdrop aria-hidden="true" class="absolute inset-0 bg-zinc-950/40" @click="emit('close')" />
      <section
        ref="panel"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        class="relative z-[7101] flex h-full max-w-full flex-col border-l border-line bg-surface-raised shadow-xl outline-none motion-safe:transition-transform focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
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
    :aria-labelledby="titleId"
    class="flex h-full shrink-0 flex-col border-l border-line bg-surface-raised outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    :class="panelWidth"
    @keydown="handleKeydown"
  >
    <PanelHeader />
    <div class="min-h-0 flex-1 overflow-y-auto p-4"><slot /></div>
  </section>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { Pin, PinOff, X } from 'lucide-vue-next'
import { appShell } from '@/styles/design'

type PanelMode = 'overlay' | 'pinned' | 'drawer'

const props = withDefaults(defineProps<{ open: boolean; title: string; mode?: PanelMode; showPin?: boolean }>(), { mode: 'overlay', showPin: true })
const emit = defineEmits<{ close: []; pinChange: [value: boolean] }>()
const titleId = `context-panel-title-${useId()}`
const panel = ref<HTMLElement>()
const teleported = computed(() => props.mode !== 'pinned')
const panelWidth = appShell.contextPanel.responsive
const focusableSelector = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const focusable = () => Array.from(panel.value?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])

const modal = (open: boolean, mode: PanelMode) => open && mode !== 'pinned'
const lockHolder = Symbol('context-panel')
const modalToken = Symbol('context-panel-modal')

function leaveModal() {
  unlockBody(lockHolder)
  leaveModalFocus(modalToken)
}

watch(() => [props.open, props.mode] as const, async ([open, mode], previous, onCleanup) => {
  let cancelled = false
  onCleanup(() => { cancelled = true })
  const [wasOpen, wasMode] = previous ?? [false, 'pinned'] as const
  const isModal = modal(open, mode)
  const wasModal = modal(wasOpen, wasMode)
  if (isModal && !wasModal) {
    enterModalFocus(modalToken, document.activeElement instanceof HTMLElement ? document.activeElement : null)
    lockBody(lockHolder)
    await nextTick()
    if (cancelled || !modal(props.open, props.mode) || !panel.value?.isConnected) return
    setModalPanel(modalToken, panel.value)
    ;(focusable()[0] ?? panel.value).focus()
  } else if (!isModal && wasModal) {
    leaveModal()
  }
}, { immediate: true })

onBeforeUnmount(leaveModal)

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.mode !== 'pinned') {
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
    h('h2', { id: titleId, class: 'min-w-0 flex-1 truncate text-sm font-semibold text-ink' }, props.title),
    props.mode !== 'drawer' && props.showPin ? h('button', {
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

<script lang="ts">
const scrollLockHolders = new Set<symbol>()
let previousBodyOverflow = ''

type ModalFocusEntry = {
  token: symbol
  previousFocus: HTMLElement | null
  panel: HTMLElement | null
}

const modalFocusStack: ModalFocusEntry[] = []

function enterModalFocus(token: symbol, previousFocus: HTMLElement | null) {
  const existing = modalFocusStack.findIndex((entry) => entry.token === token)
  if (existing !== -1) modalFocusStack.splice(existing, 1)
  modalFocusStack.push({ token, previousFocus, panel: null })
}

function setModalPanel(token: symbol, panel: HTMLElement) {
  const entry = modalFocusStack.find((candidate) => candidate.token === token)
  if (entry) entry.panel = panel
}

function leaveModalFocus(token: symbol) {
  const index = modalFocusStack.findIndex((entry) => entry.token === token)
  if (index === -1) return
  const wasTop = index === modalFocusStack.length - 1
  const [entry] = modalFocusStack.splice(index, 1)

  for (const candidate of modalFocusStack) {
    if (candidate.previousFocus && entry.panel?.contains(candidate.previousFocus)) {
      candidate.previousFocus = entry.previousFocus
    }
  }

  if (!wasTop) return
  const restoreTarget = entry.previousFocus?.isConnected
    ? entry.previousFocus
    : modalFocusStack.at(-1)?.panel
  restoreTarget?.focus()
}

function lockBody(holder: symbol) {
  if (scrollLockHolders.has(holder)) return
  if (scrollLockHolders.size === 0) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  scrollLockHolders.add(holder)
}

function unlockBody(holder: symbol) {
  if (!scrollLockHolders.delete(holder) || scrollLockHolders.size > 0) return
  document.body.style.overflow = previousBodyOverflow
  previousBodyOverflow = ''
}
</script>
