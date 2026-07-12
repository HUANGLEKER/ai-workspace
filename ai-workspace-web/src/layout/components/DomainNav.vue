<template>
  <nav v-if="visibleItems.length >= 2" class="flex h-11 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface-raised px-4 sm:px-6" :aria-label="`${domain?.label} 子导航`">
    <RouterLink v-for="item in visibleItems" :key="item.path" :to="item.path" class="whitespace-nowrap rounded-control px-3 py-1.5 text-sm transition-colors" :class="isNavItemActive(route.path, item.path) ? 'bg-accent font-medium text-accent-fg' : 'text-ink-muted hover:bg-surface hover:text-ink'" :aria-current="isNavItemActive(route.path, item.path) ? 'page' : undefined">{{ item.title }}</RouterLink>
  </nav>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { isNavItemActive, type NavDomain } from '../navigation'
const props = defineProps<{ domain: NavDomain | undefined }>()
const route = useRoute()
const authStore = useAuthStore()
const visibleItems = computed(() => props.domain?.items.filter((item) => !item.admin || authStore.isAdmin) ?? [])
</script>
