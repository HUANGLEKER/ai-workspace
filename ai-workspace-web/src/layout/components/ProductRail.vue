<template>
  <div class="contents">
    <button v-if="mobileOpen" class="fixed inset-0 z-[6999] bg-zinc-950/40 md:hidden" aria-label="关闭导航菜单" @click="$emit('closeMobile')" />
    <aside class="fixed inset-y-0 left-0 z-[7000] flex h-full w-[264px] shrink-0 flex-col border-r border-line bg-surface-raised transition-all md:static md:z-auto md:translate-x-0" :class="[collapsed ? 'md:w-[76px]' : 'md:w-[264px]', mobileOpen ? 'translate-x-0' : '-translate-x-full']">
      <div class="flex h-16 items-center gap-2.5 border-b border-line px-4">
        <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary"><ProductIcon class="h-5 w-5 text-primary-fg" /></div>
        <span v-if="!collapsed" class="truncate text-sm font-semibold text-ink">AI Workspace</span>
      </div>
      <nav class="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="产品域导航">
        <RouterLink v-for="domain in domains" :key="domain.id" :to="domain.items[0].path" class="flex items-center gap-3 rounded-control px-3 py-2.5 text-sm transition-colors" :class="[activeDomain?.id === domain.id ? 'bg-accent font-medium text-accent-fg' : 'text-ink-muted hover:bg-surface hover:text-ink', collapsed ? 'md:justify-center md:px-0' : '']" :aria-current="activeDomain?.id === domain.id ? 'page' : undefined" @click="$emit('closeMobile')">
          <component :is="domain.items[0].icon" class="h-4 w-4 shrink-0" />
          <span v-if="!collapsed" class="truncate">{{ domain.label }}</span>
        </RouterLink>
      </nav>
      <div class="border-t border-line p-3">
        <button class="flex w-full items-center gap-3 rounded-control px-3 py-2 text-ink-muted hover:bg-surface hover:text-ink" :class="collapsed ? 'md:justify-center md:px-0' : ''" @click="themeStore.cycle()">
          <component :is="themeIcon" class="h-4 w-4 shrink-0" /><span v-if="!collapsed" class="text-sm">切换主题</span>
        </button>
        <RouterLink to="/profile" class="mt-1 flex items-center gap-3 rounded-control px-3 py-2 text-ink-muted hover:bg-surface hover:text-ink" :class="collapsed ? 'md:justify-center md:px-0' : ''" @click="$emit('closeMobile')">
          <User class="h-4 w-4 shrink-0" /><span v-if="!collapsed" class="truncate text-sm">{{ userName }}</span>
        </RouterLink>
      </div>
      <button class="hidden h-11 items-center justify-center border-t border-line text-ink-muted hover:bg-surface hover:text-ink md:flex" aria-label="折叠产品导航" @click="$emit('toggle')"><PanelLeft class="h-4 w-4" /></button>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { MonitorCog, Moon, PanelLeft, Sun, User } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import { getActiveDomain, getVisibleDomains, productIcon as ProductIcon } from '../navigation'

defineProps<{ collapsed: boolean; mobileOpen: boolean }>()
defineEmits<{ toggle: []; closeMobile: [] }>()
const route = useRoute()
const authStore = useAuthStore()
const themeStore = useThemeStore()
const domains = computed(() => getVisibleDomains(authStore.isAdmin))
const activeDomain = computed(() => getActiveDomain(route.path, authStore.isAdmin))
const userName = computed(() => authStore.userInfo?.nickname || authStore.userInfo?.username || '用户')
const themeIcon = computed(() => themeStore.preference === 'light' ? Sun : themeStore.preference === 'dark' ? Moon : MonitorCog)
</script>
