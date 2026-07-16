<template>
  <div class="contents">
    <button v-if="mobileOpen" class="fixed inset-0 z-[6999] bg-zinc-950/40 md:hidden" aria-label="关闭导航菜单" @click="emit('closeMobile')" />
    <aside ref="mobileRail" data-mobile-rail class="fixed inset-y-0 left-0 z-[7000] flex h-full w-[264px] flex-col border-r border-line bg-surface-raised transition-transform md:hidden" :class="mobileOpen ? 'translate-x-0' : '-translate-x-full'" :aria-hidden="mobileOpen ? undefined : 'true'" :inert="!mobileOpen" :role="mobileOpen ? 'dialog' : undefined" :aria-modal="mobileOpen ? 'true' : undefined" aria-label="产品导航" @keydown="handleDrawerKeydown">
      <RailBrand />
      <nav class="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="产品域导航">
        <RouterLink v-for="domain in domains" :key="domain.id" :to="domain.items[0].path" class="flex items-center gap-3 rounded-control px-3 py-2.5 text-sm text-ink-muted transition-colors hover:bg-surface hover:text-ink" :class="activeDomain?.id === domain.id ? 'bg-accent font-medium text-accent-fg' : ''" :aria-current="activeDomain?.id === domain.id ? 'page' : undefined" :aria-label="domain.label" :title="domain.label" @click="emit('closeMobile')"><component :is="domain.items[0].icon" class="h-4 w-4 shrink-0" /><span class="truncate">{{ domain.label }}</span></RouterLink>
      </nav>
      <RailFooter :show-labels="true" @close-mobile="emit('closeMobile')" />
    </aside>

    <aside class="hidden h-full shrink-0 flex-col border-r border-line bg-surface-raised transition-[width] md:flex" :class="collapsed ? 'w-[76px]' : 'w-[264px]'">
      <RailBrand :show-label="!collapsed" />
      <nav class="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="产品域导航">
        <RouterLink v-for="domain in domains" :key="domain.id" :to="domain.items[0].path" class="flex items-center gap-3 rounded-control px-3 py-2.5 text-sm transition-colors" :class="[activeDomain?.id === domain.id ? 'bg-accent font-medium text-accent-fg' : 'text-ink-muted hover:bg-surface hover:text-ink', collapsed ? 'justify-center px-0' : '']" :aria-current="activeDomain?.id === domain.id ? 'page' : undefined" :aria-label="domain.label" :title="domain.label"><component :is="domain.items[0].icon" class="h-4 w-4 shrink-0" /><span v-if="!collapsed" class="truncate">{{ domain.label }}</span></RouterLink>
      </nav>
      <RailFooter :show-labels="!collapsed" />
      <button class="flex h-11 items-center justify-center border-t border-line text-ink-muted hover:bg-surface hover:text-ink" aria-label="折叠产品导航" title="折叠产品导航" @click="emit('toggle')"><PanelLeft class="h-4 w-4" /></button>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, nextTick, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { MonitorCog, Moon, PanelLeft, Sun, User } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import { getActiveDomain, getVisibleDomains, productIcon as ProductIcon } from '../navigation'

const props = defineProps<{ collapsed: boolean; mobileOpen: boolean }>()
const emit = defineEmits<{ toggle: []; closeMobile: [] }>()
const route = useRoute()
const authStore = useAuthStore()
const themeStore = useThemeStore()
const mobileRail = ref<HTMLElement>()
const domains = computed(() => getVisibleDomains(authStore.isAdmin))
const activeDomain = computed(() => getActiveDomain(route.path, authStore.isAdmin))
const userName = computed(() => authStore.userInfo?.nickname || authStore.userInfo?.username || '用户')
const themeIcon = computed(() => themeStore.preference === 'light' ? Sun : themeStore.preference === 'dark' ? Moon : MonitorCog)
const focusable = () => Array.from(mobileRail.value?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])

watch(() => props.mobileOpen, async (open) => {
  if (!open) return
  await nextTick()
  focusable()[0]?.focus()
})

const handleDrawerKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') { emit('closeMobile'); return }
  if (event.key !== 'Tab') return
  const items = focusable()
  if (!items.length) return
  const first = items[0]
  const last = items[items.length - 1]
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
}

const RailBrand = defineComponent({
  props: { showLabel: { type: Boolean, default: true } },
  setup: (componentProps) => () => h('div', { class: 'flex h-[72px] items-center gap-2.5 border-b border-line px-4' }, [h('div', { class: 'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary' }, [h(ProductIcon, { class: 'h-5 w-5 text-primary-fg' })]), componentProps.showLabel ? h('span', { class: 'truncate text-sm font-semibold text-ink' }, 'AI Workspace') : null])
})
const RailFooter = defineComponent({
  props: { showLabels: Boolean },
  emits: ['closeMobile'],
  setup: (footerProps, { emit: footerEmit }) => () => h('div', { class: 'border-t border-line p-3' }, [
    h('button', { class: ['flex w-full items-center gap-3 rounded-control px-3 py-2 text-ink-muted hover:bg-surface hover:text-ink', footerProps.showLabels ? '' : 'justify-center px-0'], 'aria-label': '切换主题', title: '切换主题', onClick: () => themeStore.cycle() }, [h(themeIcon.value, { class: 'h-4 w-4 shrink-0' }), footerProps.showLabels ? h('span', { class: 'text-sm' }, '切换主题') : null]),
    h(RouterLink, { to: '/profile', class: ['mt-1 flex items-center gap-3 rounded-control px-3 py-2 text-ink-muted hover:bg-surface hover:text-ink', footerProps.showLabels ? '' : 'justify-center px-0'], 'aria-label': '个人资料', title: '个人资料', onClick: () => footerEmit('closeMobile') }, { default: () => [h(User, { class: 'h-4 w-4 shrink-0' }), footerProps.showLabels ? h('span', { class: 'truncate text-sm' }, userName.value) : null] })
  ])
})
</script>
