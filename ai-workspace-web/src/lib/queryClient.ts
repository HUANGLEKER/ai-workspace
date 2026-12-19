import { QueryClient } from '@tanstack/react-query'
import { onUserReset } from '@/stores/userScope'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
})

// Wipe all cached server state immediately whenever user scope resets (logout / cross-tab switch).
onUserReset(() => {
  queryClient.clear()
})
