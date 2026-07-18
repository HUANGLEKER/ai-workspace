import type { DomainId } from '@/layout/navigation'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    domain?: DomainId
    fullPage?: boolean
    requiresAuth?: boolean
    requiresAdmin?: boolean
    hideGlobalTitle?: boolean
  }
}

export {}
