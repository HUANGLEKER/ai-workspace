<template>
  <header class="flex h-[72px] shrink-0 items-center justify-between bg-surface-raised/95 px-4 backdrop-blur-xl sm:px-6 shadow-sm shadow-zinc-200/20 dark:shadow-zinc-900/50 z-10">
    <div class="flex min-w-0 items-center gap-3">
      <button class="rounded-control p-2 text-ink-muted hover:bg-surface hover:text-ink md:hidden" aria-label="打开导航菜单" @click="$emit('toggleNav')"><Menu class="h-5 w-5" /></button>
      <h1 v-if="title" class="truncate text-sm font-semibold text-ink">{{ title }}</h1>
    </div>
    <div class="flex items-center gap-2">
      <slot name="actions" />
      <button class="hidden items-center gap-2 rounded-control border border-line bg-surface px-3 py-1.5 text-sm text-ink-muted hover:text-ink sm:flex" @click="$emit('openCommand')"><Search class="h-4 w-4" />命令<span class="rounded border border-line px-1.5 py-0.5 text-[10px]">Ctrl K</span></button>
      <span v-if="showServiceStatus" class="flex items-center gap-1.5 text-xs text-ink-muted"><span class="h-2 w-2 rounded-full" :class="serviceHealthy === true ? 'bg-success' : serviceHealthy === false ? 'bg-danger' : 'bg-ink-muted'" />{{ serviceHealthy === true ? '服务正常' : serviceHealthy === false ? '服务异常' : '状态未知' }}</span>
      <AppDropdown :items="menuItems" @select="handleCommand">
        <button class="flex items-center gap-2 rounded-control px-2 py-1.5 hover:bg-surface" aria-label="账户菜单" title="账户菜单"><AppAvatar :icon="User" variant="dark" size="sm" /><span class="hidden max-w-28 truncate text-sm text-ink sm:inline">{{ userName }}</span><ChevronDown class="h-3.5 w-3.5 text-ink-muted" /></button>
      </AppDropdown>
    </div>
  </header>
  <AppDialog v-model="pwdDialogVisible" title="修改密码" width="400px" @close="resetPwdForm">
    <AppFormItem label="原密码" required><AppInput v-model="pwdForm.oldPassword" type="password" placeholder="请输入原密码" /></AppFormItem>
    <AppFormItem label="新密码" required><AppInput v-model="pwdForm.newPassword" type="password" placeholder="请输入新密码（至少 6 位）" /></AppFormItem>
    <AppFormItem label="确认新密码" required><AppInput v-model="pwdForm.confirmPassword" type="password" placeholder="请再次输入新密码" /></AppFormItem>
    <template #footer><AppButton @click="pwdDialogVisible = false">取消</AppButton><AppButton variant="primary" :loading="pwdSubmitting" @click="handleUpdatePassword">确认修改</AppButton></template>
  </AppDialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronDown, Lock, LogOut, Menu, Search, User } from 'lucide-vue-next'
import { logout, updatePassword } from '@/api/auth'
import { useAuthStore } from '@/stores/auth'
import { AppAvatar, AppButton, AppDialog, AppDropdown, AppFormItem, AppInput, confirm, toast, type DropdownItem } from '@/components/ui'
defineProps({
  title: { type: String, required: true },
  serviceHealthy: { type: Boolean, default: undefined },
  showServiceStatus: { type: Boolean, default: true }
})
defineEmits<{ toggleNav: []; openCommand: [] }>()
const router = useRouter()
const authStore = useAuthStore()
const userName = computed(() => authStore.userInfo?.nickname || authStore.userInfo?.username || '用户')
const menuItems: DropdownItem[] = [{ key: 'profile', label: '个人信息', icon: User }, { key: 'password', label: '修改密码', icon: Lock }, { key: 'logout', label: '退出登录', icon: LogOut, danger: true, divided: true }]
const pwdDialogVisible = ref(false)
const pwdSubmitting = ref(false)
const pwdForm = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' })
const resetPwdForm = () => Object.assign(pwdForm, { oldPassword: '', newPassword: '', confirmPassword: '' })
const handleCommand = async (cmd: string) => {
  if (cmd === 'profile') return void router.push('/profile')
  if (cmd === 'password') return void (pwdDialogVisible.value = true)
  if (cmd !== 'logout') return
  if (!await confirm({ title: '退出确认', message: '确定要退出登录吗？', confirmText: '确定退出', danger: true })) return
  try { await logout() } catch {}
  authStore.logout()
  router.push('/login')
}
const handleUpdatePassword = async () => {
  if (!pwdForm.oldPassword) return void toast.warning('请输入原密码')
  if (!pwdForm.newPassword || pwdForm.newPassword.length < 6) return void toast.warning('新密码至少 6 位')
  if (pwdForm.newPassword !== pwdForm.confirmPassword) return void toast.warning('两次输入的新密码不一致')
  pwdSubmitting.value = true
  try { await updatePassword({ oldPassword: pwdForm.oldPassword, newPassword: pwdForm.newPassword }); pwdDialogVisible.value = false; authStore.logout(); router.push('/login') } finally { pwdSubmitting.value = false }
}
</script>
