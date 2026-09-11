<template>
  <div class="contents">
    <button v-if="mobileOpen" class="fixed inset-0 z-[6999] bg-zinc-950/40 md:hidden" aria-label="关闭导航菜单" @click="emit('closeMobile')" />
    <aside
      ref="mobileRail"
      data-mobile-rail
      class="fixed inset-y-0 left-0 z-[7000] flex h-full w-[264px] flex-col border-r border-line bg-surface-raised transition-transform md:hidden"
      :class="mobileOpen ? 'translate-x-0' : '-translate-x-full'"
      :aria-hidden="mobileOpen ? undefined : 'true'"
      :inert="!mobileOpen"
      :role="mobileOpen ? 'dialog' : undefined"
      :aria-modal="mobileOpen ? 'true' : undefined"
      aria-label="产品导航"
      @keydown="handleDrawerKeydown"
    >
      <RailBrand />
      <nav class="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="产品域导航">
        <RouterLink
          v-for="domain in domains"
          :key="domain.id"
          :to="domain.items[0].path"
          class="flex items-center gap-3 rounded-control px-3 py-2.5 text-sm text-ink-muted transition-colors hover:bg-surface hover:text-ink"
          :class="activeDomain?.id === domain.id ? 'bg-accent font-medium text-accent-fg' : ''"
          :aria-current="activeDomain?.id === domain.id ? 'page' : undefined"
          :aria-label="domain.label"
          :title="domain.label"
          @click="emit('closeMobile')"
        >
          <component :is="domain.items[0].icon" class="h-4 w-4 shrink-0" />
          <span class="truncate">{{ domain.label }}</span>
        </RouterLink>
      </nav>
      <div class="border-t border-line/60 p-3 space-y-1">
        <button
          class="flex w-full items-center gap-3 rounded-control px-3 py-2 text-ink-muted transition-colors hover:bg-surface hover:text-ink"
          aria-label="切换主题"
          title="切换主题"
          @click="themeStore.cycle()"
        >
          <component :is="themeIcon" class="h-4 w-4 shrink-0" />
          <span class="text-sm">切换主题</span>
        </button>
        <RouterLink
          to="/profile"
          class="flex items-center gap-3 rounded-control px-3 py-2 text-ink-muted transition-colors hover:bg-surface hover:text-ink"
          aria-label="个人资料"
          title="个人资料"
          @click="emit('closeMobile')"
        >
          <User class="h-4 w-4 shrink-0" />
          <span class="truncate text-sm">{{ userName }}</span>
        </RouterLink>
      </div>
    </aside>

    <TooltipProvider :delay-duration="200">
      <aside
        class="hidden h-full shrink-0 flex-col bg-surface-raised transition-[width] duration-200 ease-out md:flex"
        :class="collapsed ? 'w-[76px]' : 'w-[264px]'"
      >
      <RailBrand :show-label="!collapsed" />
      <nav class="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="产品域导航">
        <RouterLink
          v-for="domain in domains"
          :key="domain.id"
          :to="domain.items[0].path"
          class="flex items-center gap-3 rounded-control px-3 py-2.5 text-sm transition-colors"
          :class="[activeDomain?.id === domain.id ? 'bg-accent font-medium text-accent-fg' : 'text-ink-muted hover:bg-surface hover:text-ink', collapsed ? 'justify-center px-0' : '']"
          :aria-current="activeDomain?.id === domain.id ? 'page' : undefined"
          :aria-label="domain.label"
          :title="domain.label"
        >
          <AppTooltip v-if="collapsed" :content="domain.label" side="right">
            <component :is="domain.items[0].icon" class="h-4 w-4 shrink-0" />
          </AppTooltip>
          <component :is="domain.items[0].icon" v-else class="h-4 w-4 shrink-0" />
          <span v-if="!collapsed" class="truncate">{{ domain.label }}</span>
        </RouterLink>
      </nav>

      <!-- Desktop Rail Footer -->
      <div class="border-t border-line/60 p-3 space-y-1">
        <!-- 切换主题 -->
        <AppTooltip v-if="collapsed" content="切换主题" side="right">
          <button
            class="flex w-full items-center justify-center rounded-control py-2 text-ink-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            aria-label="切换主题"
            title="切换主题"
            @click="themeStore.cycle()"
          >
            <component :is="themeIcon" class="h-4 w-4 shrink-0" />
          </button>
        </AppTooltip>
        <button
          v-else
          class="flex w-full items-center gap-3 rounded-control px-3 py-2 text-ink-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          aria-label="切换主题"
          title="切换主题"
          @click="themeStore.cycle()"
        >
          <component :is="themeIcon" class="h-4 w-4 shrink-0" />
          <span class="text-sm">切换主题</span>
        </button>

        <!-- 个人资料 -->
        <AppTooltip v-if="collapsed" :content="`个人资料 (${userName})`" side="right">
          <RouterLink
            to="/profile"
            class="flex w-full items-center justify-center rounded-control py-2 text-ink-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            aria-label="个人资料"
            title="个人资料"
          >
            <User class="h-4 w-4 shrink-0" />
          </RouterLink>
        </AppTooltip>
        <RouterLink
          v-else
          to="/profile"
          class="flex items-center gap-3 rounded-control px-3 py-2 text-ink-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          aria-label="个人资料"
          title="个人资料"
        >
          <User class="h-4 w-4 shrink-0" />
          <span class="truncate text-sm">{{ userName }}</span>
        </RouterLink>

        <!-- 分割线 -->
        <div class="my-1.5 h-px bg-line/60" />

        <!-- 现代化收起/展开导航按钮 -->
        <AppTooltip v-if="collapsed" :content="`展开产品导航 (${shortcutKey})`" side="right">
          <button
            data-rail-toggle
            class="group flex w-full items-center justify-center rounded-control py-2 text-ink-muted transition-all duration-200 hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-95"
            :aria-label="collapsed ? '展开产品导航' : '折叠产品导航'"
            :title="`展开产品导航 (${shortcutKey})`"
            @click="emit('toggle')"
          >
            <PanelLeftOpen class="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-ink" />
          </button>
        </AppTooltip>
        <button
          v-else
          data-rail-toggle
          class="group flex w-full items-center justify-between rounded-control px-3 py-2 text-ink-muted transition-all duration-200 hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-[0.99]"
          :aria-label="collapsed ? '展开产品导航' : '折叠产品导航'"
          :title="`折叠产品导航 (${shortcutKey})`"
          @click="emit('toggle')"
        >
          <div class="flex min-w-0 items-center gap-3">
            <PanelLeftClose class="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 group-hover:-translate-x-0.5 group-hover:text-ink" />
            <span class="truncate text-sm font-normal">收起导航</span>
          </div>
          <kbd class="hidden items-center rounded border border-line/80 bg-surface-sunken/60 px-1.5 py-0.5 text-[10px] font-mono text-ink-muted/70 transition-colors group-hover:border-line group-hover:text-ink-muted sm:inline-flex">
            {{ shortcutKey }}
          </kbd>
        </button>
      </div>
      </aside>
    </TooltipProvider>
  </div>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { MonitorCog, Moon, PanelLeftClose, PanelLeftOpen, Sun, User } from 'lucide-vue-next'
import { TooltipProvider } from 'radix-vue'
import { AppTooltip } from '@/components/ui'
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

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPod|iPad/i.test(navigator.userAgent || navigator.platform)
const shortcutKey = isMac ? '⌘B' : 'Ctrl B'

const handleGlobalKeydown = (event: KeyboardEvent) => {
  if (event.defaultPrevented) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
    const target = event.target as HTMLElement | null
    const isEditable =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    if (!isEditable) {
      event.preventDefault()
      emit('toggle')
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown)
})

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
  setup: (componentProps) => () => h('div', { class: 'flex h-[72px] items-center gap-2.5 px-4' }, [h('div', { class: 'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary shadow-sm shadow-primary/20' }, [h(ProductIcon, { class: 'h-5 w-5 text-primary-fg' })]), componentProps.showLabel ? h('span', { class: 'truncate text-sm font-semibold text-ink' }, 'AI Workspace') : null])
})
</script>
