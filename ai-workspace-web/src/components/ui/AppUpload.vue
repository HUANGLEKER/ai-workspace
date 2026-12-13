<template>
  <div>
    <input
      ref="inputRef"
      type="file"
      class="hidden"
      :accept="accept"
      :multiple="multiple"
      @change="onPick"
    />
    <span @click="inputRef?.click()">
      <slot>
        <AppButton variant="primary" :icon="Upload" :loading="uploading">上传文件</AppButton>
      </slot>
    </span>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件上传组件
 *
 * 通过原生 fetch 携带 Authorization 头直传后端，
 * beforeUpload 返回 false 可拦截单个文件；每个文件独立上报 success/error。
 */
import { ref } from 'vue'
import { Upload } from 'lucide-vue-next'
import AppButton from './AppButton.vue'
import { sessionCurrent, sessionToken, userEpoch, userSignal } from '@/stores/userScope'

const props = defineProps<{
  action: string
  data?: Record<string, string | number>
  accept?: string
  multiple?: boolean
  beforeUpload?: (file: File) => boolean
}>()

// success 第二参为后端解析后的响应体（标准包装 {code,message,data}），调用方按需取用
const emit = defineEmits<{ success: [File, unknown?]; error: [File] }>()

const inputRef = ref<HTMLInputElement>()
const uploading = ref(false)

async function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length) return

  uploading.value = true
  const epoch = userEpoch()
  try {
    for (const file of files) {
      if (!sessionCurrent(epoch)) return
      if (props.beforeUpload && !props.beforeUpload(file)) continue
      const form = new FormData()
      form.append('file', file)
      for (const [k, v] of Object.entries(props.data || {})) form.append(k, String(v))
      try {
        const token = sessionToken()
        if (token === null) return
        const res = await fetch(props.action, {
          method: 'POST',
          signal: userSignal(),
          headers: { Authorization: `Bearer ${token}` },
          body: form
        })
        if (!res.ok) throw new Error(String(res.status))
        // 部分调用方需要后端返回体（如头像上传拿 presigned URL）；非 JSON 时回退 undefined
        const body = await res.json().catch(() => undefined)
        if (sessionCurrent(epoch)) emit('success', file, body)
      } catch {
        if (sessionCurrent(epoch)) emit('error', file)
      }
    }
  } finally {
    uploading.value = false
  }
}
</script>
