<template>
  <div class="flex h-screen overflow-hidden bg-canvas text-ink">
    <ProductRail :collapsed="preferences.railCollapsed" :mobile-open="mobileNavOpen" @toggle="setRailCollapsed(!preferences.railCollapsed)" @close-mobile="closeMobileNav" />
    <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <GlobalHeader :title="pageTitle" :service-healthy="serviceHealthy" :show-service-status="showServiceStatus" @toggle-nav="toggleMobileNav" @open-command="openCommand" />
      <DomainNav :domain="activeDomain" />
      <router-view v-slot="{ Component, route: viewRoute }">
        <main class="flex flex-1 flex-col overflow-hidden scroll-smooth" :class="viewRoute.meta.fullPage ? 'bg-surface' : 'overflow-y-auto bg-canvas px-4 py-5 sm:px-6 sm:py-7 xl:px-8'">
          <transition mode="out-in" enter-active-class="transition-all duration-250 ease-out" enter-from-class="opacity-0 translate-y-1" leave-active-class="transition-all duration-150 ease-in" leave-to-class="opacity-0 -translate-y-1">
            <component :is="Component" :key="viewRoute.path" />
          </transition>
        </main>
      </router-view>
    </div>
    <ForcePasswordChange />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { getServiceHealth } from '@/api/monitor'
import { useAuthStore } from '@/stores/auth'
import DomainNav from './components/DomainNav.vue'
import ForcePasswordChange from './components/ForcePasswordChange.vue'
import GlobalHeader from './components/GlobalHeader.vue'
import ProductRail from './components/ProductRail.vue'
import { getActiveDomain } from './navigation'
import { useWorkspacePreferences } from './useWorkspacePreferences'
import { summarizeWorkspaceHealth } from './workspaceHealth'

const route = useRoute()
const authStore = useAuthStore()
const mobileNavOpen = ref(false)
const serviceHealthy = ref<boolean>()
let mobileNavTrigger: HTMLElement | null = null
const { preferences, setRailCollapsed } = useWorkspacePreferences()
const activeDomain = computed(() => getActiveDomain(route.path, authStore.isAdmin))
const showServiceStatus = computed(() => authStore.isAdmin && serviceHealthy.value !== undefined)
const pageTitle = computed(() => route.meta.hideGlobalTitle ? '' : ((route.meta.title as string) || activeDomain.value?.label || '工作台'))
const openCommand = () => window.dispatchEvent(new CustomEvent('workspace:open-command'))
const toggleMobileNav = () => {
  if (!mobileNavOpen.value) mobileNavTrigger = document.activeElement as HTMLElement | null
  mobileNavOpen.value ? closeMobileNav() : (mobileNavOpen.value = true)
}
const closeMobileNav = () => {
  if (!mobileNavOpen.value) return
  mobileNavOpen.value = false
  requestAnimationFrame(() => mobileNavTrigger?.focus())
}
watch(() => route.path, closeMobileNav)
onMounted(async () => {
  if (!authStore.isAdmin) return
  try {
    serviceHealthy.value = summarizeWorkspaceHealth(await getServiceHealth())
  } catch {
    serviceHealthy.value = undefined
  }
})
</script>
