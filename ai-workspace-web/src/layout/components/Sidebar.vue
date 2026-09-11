<template>
  <aside
    class="fixed inset-y-0 left-0 z-[7000] flex h-full w-[264px] shrink-0 flex-col border-r border-line bg-surface-raised transition-all duration-200 ease-out md:static md:z-auto md:translate-x-0"
    :class="[
      collapsed ? 'md:w-[76px]' : 'md:w-[264px]',
      mobileOpen ? 'translate-x-0' : '-translate-x-full'
    ]"
  >
    <div class="flex h-16 items-center gap-2.5 border-b border-line px-4">
      <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary">
        <ProductIcon class="h-4.5 w-4.5 text-primary-fg" />
      </div>
      <span v-if="!collapsed" class="truncate text-sm font-semibold text-zinc-800 dark:text-zinc-100">AI Workspace</span>
    </div>

    <nav class="flex-1 overflow-y-auto overflow-x-hidden px-3 py-3">
      <template v-for="group in visibleGroups" :key="group.label">
        <div
          v-if="group.label && !collapsed"
          class="mb-1 mt-4 px-3 text-xs font-medium text-zinc-400 first:mt-0 dark:text-zinc-500"
        >
          {{ group.label }}
        </div>
        <div v-else-if="group.label && collapsed" class="my-3 h-px bg-line" />

        <router-link
          v-for="item in group.items"
          :key="item.path"
          :to="item.path"
          class="mb-1 flex items-center gap-2.5 rounded-control px-3 py-2 text-sm transition-all duration-200 ease-out"
          :class="[
            isActivePath(item.path)
              ? 'bg-accent font-medium text-accent-fg shadow-sm'
              : 'text-zinc-500 hover:bg-zinc-100/50 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100',
            collapsed ? 'justify-center px-0' : ''
          ]"
        >
          <AppTooltip v-if="collapsed" :content="item.title" side="right">
            <component :is="item.icon" class="h-4 w-4 shrink-0" />
          </AppTooltip>
          <component :is="item.icon" v-else class="h-4 w-4 shrink-0" />
          <span v-if="!collapsed" class="truncate">{{ item.title }}</span>
        </router-link>
      </template>
    </nav>

    <div class="border-t border-line/60 p-3">
      <AppTooltip v-if="collapsed" content="展开侧边栏" side="right">
        <button
          class="group flex w-full items-center justify-center rounded-control py-2 text-ink-muted transition-all duration-200 hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-95"
          aria-label="展开侧边栏"
          title="展开侧边栏"
          @click="$emit('toggle')"
        >
          <PanelLeftOpen class="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-ink" />
        </button>
      </AppTooltip>
      <button
        v-else
        class="group flex w-full items-center justify-between rounded-control px-3 py-2 text-ink-muted transition-all duration-200 hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-[0.99]"
        aria-label="折叠侧边栏"
        title="折叠侧边栏"
        @click="$emit('toggle')"
      >
        <div class="flex min-w-0 items-center gap-3">
          <PanelLeftClose class="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 group-hover:-translate-x-0.5 group-hover:text-ink" />
          <span class="truncate text-sm font-normal">收起侧栏</span>
        </div>
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { AppTooltip } from '@/components/ui'
import { getVisibleNavGroups, isNavItemActive, productIcon as ProductIcon } from '../navigation'

defineProps<{ collapsed: boolean; mobileOpen?: boolean }>()
defineEmits<{ toggle: [] }>()

const route = useRoute()
const authStore = useAuthStore()

const visibleGroups = computed(() => getVisibleNavGroups(authStore.isAdmin))
const isActivePath = (path: string) => isNavItemActive(route.path, path)
</script>
