<template>
  <PageShell max-width="content" gap="lg">
    <PageHeader title="个人设置" description="管理个人资料、头像和账号安全。" />

    <div class="grid min-w-0 grid-cols-1 gap-8 lg:grid-cols-[320px_1fr]">
      <div class="flex flex-col gap-6">
        <ContentSection title="账号概览" description="当前登录账号和访问身份。">
          <div class="flex flex-col items-center rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <div class="h-24 w-24 shrink-0 overflow-hidden rounded-3xl bg-surface-subtle ring-4 ring-surface-raised">
              <img v-if="avatarUrl" :src="avatarUrl" alt="头像" class="h-full w-full object-cover" />
              <AppAvatar v-else :icon="User" variant="dark" size="lg" class="!h-full !w-full !rounded-none" />
            </div>
            <strong class="mt-4 text-xl font-bold tracking-tight text-ink">{{ userInfo?.nickname || userInfo?.username }}</strong>
            <span class="mt-1 text-sm text-ink-muted">@{{ userInfo?.username }}</span>
            <div class="mt-3 flex flex-wrap justify-center gap-2">
              <AppTag v-for="role in userInfo?.roles || []" :key="role" class="bg-primary/10 text-primary">{{ roleLabel(role) }}</AppTag>
            </div>
            <AppUpload
              class="mt-6 w-full"
              action="/api/auth/avatar"
              accept="image/*"
              :before-upload="beforeAvatarUpload"
              :disabled="avatarBusy"
              @success="onAvatarUploaded"
              @error="onAvatarUploadError"
            >
              <AppButton :icon="Camera" :loading="avatarBusy" :disabled="avatarBusy" block>更换头像</AppButton>
            </AppUpload>
          </div>
        </ContentSection>

        <div class="rounded-2xl border border-line bg-surface p-4 shadow-sm">
          <div class="flex items-center justify-between gap-4">
            <div class="flex flex-col">
              <span class="text-sm font-medium text-ink">账号状态</span>
              <span class="text-xs text-ink-muted">当前账号的安全状态</span>
            </div>
            <AppTag :variant="userInfo?.mustChangePwd ? 'warning' : 'success'">
              {{ userInfo?.mustChangePwd ? '需要修改密码' : '正常' }}
            </AppTag>
          </div>
        </div>
      </div>

      <div class="flex min-w-0 flex-col gap-8">
        <ContentSection title="基本资料" description="昵称会展示在工作台中，邮箱用于账号联系。">
          <div class="rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <div class="grid gap-5">
              <AppFormItem label="用户名">
                <AppInput :model-value="userInfo?.username || ''" disabled class="bg-surface-subtle" />
              </AppFormItem>
              <AppFormItem label="昵称" required>
                <AppInput v-model="form.nickname" placeholder="请输入昵称" @input="profileDirty = true" />
              </AppFormItem>
              <AppFormItem label="邮箱">
                <AppInput v-model="form.email" placeholder="请输入邮箱" @input="profileDirty = true" />
              </AppFormItem>
              <div class="mt-2 flex justify-end border-t border-line pt-5">
                <AppButton variant="primary" :loading="saving" :disabled="saving" @click="handleSaveProfile">保存修改</AppButton>
              </div>
            </div>
          </div>
        </ContentSection>

        <ContentSection title="账号安全" description="定期更新密码可降低账号被盗风险。">
          <div class="rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <div class="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div class="text-sm font-medium text-ink">登录密码</div>
                <div class="mt-1 max-w-sm text-xs text-ink-muted leading-relaxed">修改成功后将退出当前登录并要求重新认证。为了您的账号安全，建议定期更换密码。</div>
              </div>
              <AppButton :icon="Lock" @click="pwdDialogVisible = true">修改密码</AppButton>
            </div>
          </div>
        </ContentSection>
      </div>
    </div>

    <AppDialog v-model="pwdDialogVisible" title="修改密码" width="400px" @close="resetPwdForm">
      <AppFormItem label="原密码" required>
        <AppInput v-model="pwdForm.oldPassword" type="password" autocomplete="current-password" placeholder="请输入原密码" />
      </AppFormItem>
      <AppFormItem label="新密码" required>
        <AppInput v-model="pwdForm.newPassword" type="password" autocomplete="new-password" placeholder="请输入新密码（至少6位）" />
      </AppFormItem>
      <AppFormItem label="确认新密码" required>
        <AppInput v-model="pwdForm.confirmPassword" type="password" autocomplete="new-password" placeholder="请再次输入新密码" />
      </AppFormItem>
      <template #footer>
        <AppButton :disabled="pwdSubmitting" @click="pwdDialogVisible = false">取消</AppButton>
        <AppButton variant="primary" :loading="pwdSubmitting" :disabled="pwdSubmitting" @click="handleUpdatePassword">确认修改</AppButton>
      </template>
    </AppDialog>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Camera, Lock, User } from 'lucide-vue-next'
import { logout as revokeSession, updatePassword, updateProfile } from '@/api/auth'
import { useAuthStore } from '@/stores/auth'
import {
  AppAvatar, AppButton, AppDialog, AppFormItem, AppInput, AppTag, AppUpload,
  ContentSection, PageHeader, PageShell, toast
} from '@/components/ui'
import { parseAvatarUpload, validateAvatarFile } from './workspace'

const router = useRouter()
const authStore = useAuthStore()
const userInfo = computed(() => authStore.userInfo)
const alive = ref(true)
const saving = ref(false)
const avatarBusy = ref(false)
const pwdDialogVisible = ref(false)
const pwdSubmitting = ref(false)
const profileDirty = ref(false)
const avatarUrl = ref('')
const form = reactive({ nickname: '', email: '' })
const pwdForm = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' })

watch(userInfo, info => {
  if (!info) return
  if (!profileDirty.value) {
    form.nickname = info.nickname || ''
    form.email = info.email || ''
  }
  if (!avatarBusy.value) avatarUrl.value = info.avatar || ''
}, { immediate: true })

watch(pwdDialogVisible, open => { if (!open) resetPwdForm() })

onBeforeUnmount(() => { alive.value = false })

const roleLabel = (code: string) => code.replace(/^ROLE_/, '')
const errorMessage = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback

async function handleSaveProfile() {
  if (saving.value) return
  const nickname = form.nickname.trim()
  const email = form.email.trim()
  if (!nickname) { toast.warning('请输入昵称'); return }
  saving.value = true
  try {
    await updateProfile({ nickname, email })
    if (!alive.value) return
    if (authStore.userInfo) authStore.setUserInfo({ ...authStore.userInfo, nickname, email })
    if (form.nickname.trim() === nickname && form.email.trim() === email) {
      form.nickname = nickname
      form.email = email
      profileDirty.value = false
    }
    toast.success('资料已更新')
  } catch (error) {
    if (alive.value) toast.error(errorMessage(error, '资料保存失败'))
  } finally {
    if (alive.value) saving.value = false
  }
}

function beforeAvatarUpload(file: File) {
  if (avatarBusy.value) return false
  const error = validateAvatarFile(file)
  if (error) { toast.warning(error); return false }
  avatarBusy.value = true
  return true
}

function onAvatarUploaded(_file: File, body: unknown) {
  if (!alive.value) return
  avatarBusy.value = false
  const url = parseAvatarUpload(body)
  if (!url) { toast.error('头像上传响应无效'); return }
  avatarUrl.value = url
  if (authStore.userInfo) authStore.setUserInfo({ ...authStore.userInfo, avatar: url })
  toast.success('头像已更新')
}

function onAvatarUploadError() {
  if (!alive.value) return
  avatarBusy.value = false
  toast.error('头像上传失败')
}

function resetPwdForm() {
  pwdForm.oldPassword = ''
  pwdForm.newPassword = ''
  pwdForm.confirmPassword = ''
}

async function handleUpdatePassword() {
  if (pwdSubmitting.value) return
  if (!pwdForm.oldPassword) { toast.warning('请输入原密码'); return }
  if (!pwdForm.newPassword || pwdForm.newPassword.length < 6) { toast.warning('新密码至少6位'); return }
  if (pwdForm.newPassword !== pwdForm.confirmPassword) { toast.warning('两次输入的新密码不一致'); return }
  pwdSubmitting.value = true
  try {
    await updatePassword({ oldPassword: pwdForm.oldPassword, newPassword: pwdForm.newPassword })
    if (!alive.value) return
  } catch (error) {
    if (alive.value) {
      pwdSubmitting.value = false
      toast.error(errorMessage(error, '密码修改失败'))
    }
    return
  }
  try {
    await revokeSession()
  } catch {
    // 密码已经更新，服务端注销失败不能阻止本地凭据清理。
  } finally {
    if (alive.value) {
      pwdDialogVisible.value = false
      authStore.logout()
      await router.replace('/login').catch(() => undefined)
    }
  }
  if (alive.value) pwdSubmitting.value = false
}
</script>
