<template>
  <DialogRoot :open="modelValue" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-[8000] bg-zinc-950/30 transition-all duration-200 ease-out" />
      <DialogContent
        ref="contentRef"
        data-app-dialog
        tabindex="-1"
        class="fixed left-1/2 top-1/2 z-[8001] flex max-h-[85vh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-line bg-surface shadow-md transition-all duration-200 ease-out focus:outline-none"
        :style="{ maxWidth: width }"
        @open-auto-focus="handleOpenAutoFocus"
      >
        <div class="flex items-center justify-between border-b border-line px-6 py-4">
          <DialogTitle class="text-base font-semibold text-zinc-800 dark:text-zinc-100">{{ title }}</DialogTitle>
          <DialogClose
            class="rounded-xl p-1.5 text-zinc-500 transition-all duration-200 ease-out hover:bg-zinc-100/50 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X class="h-4 w-4" />
          </DialogClose>
        </div>
        <div data-dialog-body class="flex-1 overflow-y-auto px-6 py-5">
          <slot />
        </div>
        <div v-if="$slots.footer" class="flex justify-end gap-2 border-t border-line px-6 py-4">
          <slot name="footer" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogClose } from 'radix-vue'
import { X } from 'lucide-vue-next'
import { nextTick, ref, watch, type ComponentPublicInstance } from 'vue'

const props = withDefaults(defineProps<{ modelValue: boolean; title?: string; width?: string }>(), { width: '520px' })

const emit = defineEmits<{ 'update:modelValue': [boolean]; close: [] }>()
const contentRef = ref<ComponentPublicInstance | HTMLElement | null>(null)
function focusInitial() {
  void nextTick(() => {
    window.setTimeout(() => {
      const raw = contentRef.value
      const content = raw instanceof HTMLElement ? raw : raw?.$el as HTMLElement | undefined
      const selector = '[autofocus], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      const target = content?.querySelector<HTMLElement>('[data-dialog-body]')?.querySelector<HTMLElement>(selector)
        ?? content?.querySelector<HTMLElement>(selector)
      ;(target ?? content)?.focus()
    }, 0)
  })
}

function handleOpenAutoFocus(event: Event) {
  event.preventDefault()
  focusInitial()
}

watch(() => props.modelValue, (open) => { if (open) focusInitial() }, { immediate: true, flush: 'post' })

function onOpenChange(open: boolean) {
  emit('update:modelValue', open)
  if (!open) emit('close')
}
</script>
