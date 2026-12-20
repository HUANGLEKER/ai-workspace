import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
import { setSessionExpiredHandler } from '@/api/authSession'
import { queryClient } from '@/lib/queryClient'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import './styles/global.css'

setSessionExpiredHandler(() => {
  const current = router.state.location
  if (current.pathname !== '/login') {
    void router.navigate({
      to: '/login',
      search: { redirect: current.href },
      replace: true,
    })
  }
})

function AppRoot() {
  const sessionChanged = useAuthStore((s) => s.sessionChanged)
  const isDark = useThemeStore((s) => s.isDark)

  useEffect(() => {
    if (!sessionChanged) return
    // Drop component-local drafts, dialogs and route state when another tab changes credentials.
    window.location.replace('/')
  }, [sessionChanged])

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster position="top-right" richColors theme={isDark ? 'dark' : 'light'} />
    </QueryClientProvider>
  )
}

const rootEl = document.getElementById('app')
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <AppRoot />
    </StrictMode>,
  )
}
