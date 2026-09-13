import { afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { refreshSession } from '../authSession'
import { useAuthStore } from '@/stores/auth'
vi.mock('@/api/auth',()=>({getUserInfo:vi.fn()}))
afterEach(()=>vi.unstubAllGlobals())
it('does not restore credentials after logout during refresh',async()=>{
 setActivePinia(createPinia());const auth=useAuthStore();auth.setToken('old')
 let resolve!: (value: Response)=>void
 vi.stubGlobal('fetch',vi.fn(()=>new Promise<Response>(r=>{resolve=r})))
 const pending=refreshSession();auth.logout()
 resolve(new Response(JSON.stringify({code:200,data:{token:'new'}})))
 expect(await pending).toBe(false)
 expect(auth.token).toBe('')
 expect(localStorage.getItem('token')).toBeNull()
})
