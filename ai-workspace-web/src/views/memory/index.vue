<template>
  <PageShell>
    <PageHeader title="记忆中心" description="管理长期偏好、项目事实、会话上下文和禁用记忆。">
      <template #actions>
        <AppButton variant="primary" :icon="Plus" @click="openDialog()">新建记忆</AppButton>
      </template>
    </PageHeader>

    <PageToolbar>
      <AppSearch v-model="filters.keyword" placeholder="搜索标题或内容" class="!w-64 max-w-64" @enter="load" />
      <AppSelect v-model="filters.memoryType" :options="memoryTypeOptions" class="!w-40 max-w-40" />
      <AppSelect v-model="filters.status" :options="statusOptions" class="!w-36 max-w-36" />
      <AppButton variant="primary" :icon="Search" @click="load">搜索</AppButton>
      <AppButton @click="reset">重置</AppButton>
    </PageToolbar>

    <div class="relative grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
      <div
        v-for="item in memories"
        :key="item.id"
        class="flex min-h-56 flex-col rounded-xl border border-line bg-surface p-4 shadow-[0_10px_30px_-10px_rgba(0,0,0,0.04)] transition-all duration-200 ease-out hover:shadow-md"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h3 class="truncate text-sm font-semibold text-ink">{{ item.title || typeLabel(item.memoryType) }}</h3>
            <p class="mt-1 text-xs text-ink-muted">{{ scopeLabel(item.scopeType) }} · {{ confidenceText(item.confidence) }}</p>
          </div>
          <AppTag :variant="item.status === 0 ? 'warning' : 'success'">{{ item.status === 0 ? '已禁用' : '启用' }}</AppTag>
        </div>
        <p class="mt-3 min-h-20 whitespace-pre-wrap break-words text-sm leading-6 text-ink">{{ item.content }}</p>
        <div class="mt-4 flex flex-wrap gap-2">
          <AppTag variant="info">{{ typeLabel(item.memoryType) }}</AppTag>
          <AppTag>{{ item.sourceType || 'manual' }}</AppTag>
        </div>
        <div class="mt-4 flex justify-end gap-1">
          <AppButton size="sm" variant="ghost" :icon="Pencil" @click="openDialog(item)">编辑</AppButton>
          <AppButton v-if="item.status !== 0" size="sm" variant="ghost" :icon="Ban" @click="handleDisable(item.id!)">禁用</AppButton>
          <AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click="handleDelete(item.id!)">删除</AppButton>
        </div>
      </div>

      <AppEmpty v-if="!loading && memories.length === 0" class="col-span-full py-16" description="还没有记忆" :icon="Brain" />
      <AppLoading v-if="loading" overlay />
    </div>

    <AppPagination
      v-if="total > page.size"
      v-model:page="page.page"
      v-model:size="page.size"
      :total="total"
      class="mt-4"
      @change="load"
    />

    <AppDialog v-model="dialogVisible" :title="editing ? '编辑记忆' : '新建记忆'" width="640px" @close="resetForm">
      <AppFormItem label="标题">
        <AppInput v-model="form.title" placeholder="一句话标题" />
      </AppFormItem>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <AppFormItem label="类型" required>
          <AppSelect v-model="form.memoryType" :options="memoryTypeOptions.slice(1)" />
        </AppFormItem>
        <AppFormItem label="作用域" required>
          <AppSelect v-model="form.scopeType" :options="scopeTypeOptions" />
        </AppFormItem>
      </div>
      <AppFormItem label="内容" required>
        <AppTextarea v-model="form.content" :rows="6" placeholder="稳定、可复用的上下文或偏好" />
      </AppFormItem>
      <template #footer>
        <AppButton @click="dialogVisible = false">取消</AppButton>
        <AppButton variant="primary" :loading="submitting" @click="handleSubmit">{{ editing ? '保存修改' : '确认创建' }}</AppButton>
      </template>
    </AppDialog>
  </PageShell>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { Ban, Brain, Pencil, Plus, Search, Trash2 } from 'lucide-vue-next'
import {
  addMemory, deleteMemory, disableMemory, pageMemories, updateMemory,
  type MemoryItem
} from '@/api/memory'
import {
  AppButton, AppDialog, AppEmpty, AppFormItem, AppInput, AppLoading, AppPagination,
  AppSearch, AppSelect, AppTag, AppTextarea, PageHeader, PageShell, PageToolbar,
  confirm, toast
} from '@/components/ui'

const memoryTypeOptions = [
  { label: '全部类型', value: '' },
  { label: '偏好', value: 'preference' },
  { label: '画像', value: 'profile' },
  { label: '项目', value: 'project' },
  { label: '技能', value: 'skill' },
  { label: '约束', value: 'constraint' },
  { label: '决策', value: 'decision' },
  { label: '会话', value: 'session' }
]
const scopeTypeOptions = [
  { label: '全局', value: 'global' },
  { label: 'Chat', value: 'chat' },
  { label: 'RAG', value: 'rag' },
  { label: 'Agent', value: 'agent' },
  { label: 'Workflow', value: 'workflow' },
  { label: '项目', value: 'project' }
]
const statusOptions = [
  { label: '全部状态', value: '' },
  { label: '启用', value: '1' },
  { label: '已禁用', value: '0' }
]

const loading = ref(false)
const submitting = ref(false)
const memories = ref<MemoryItem[]>([])
const total = ref(0)
const page = reactive({ page: 1, size: 12 })
const filters = reactive({ keyword: '', memoryType: '', status: '' })
const dialogVisible = ref(false)
const editing = ref<MemoryItem | null>(null)
const form = reactive<MemoryItem>({ memoryType: 'preference', scopeType: 'global', content: '', title: '' })

onMounted(load)

async function load() {
  loading.value = true
  try {
    const result = await pageMemories({
      page: page.page,
      size: page.size,
      keyword: filters.keyword || undefined,
      memoryType: filters.memoryType || undefined,
      status: filters.status === '' ? undefined : Number(filters.status)
    })
    memories.value = result.records
    total.value = result.total
  } catch {
    memories.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

function reset() {
  Object.assign(filters, { keyword: '', memoryType: '', status: '' })
  page.page = 1
  load()
}

function openDialog(row?: MemoryItem) {
  editing.value = row || null
  Object.assign(form, row || { memoryType: 'preference', scopeType: 'global', content: '', title: '' })
  dialogVisible.value = true
}

function resetForm() {
  editing.value = null
}

async function handleSubmit() {
  if (!form.memoryType || !form.scopeType || !form.content.trim()) {
    toast.warning('请填写类型、作用域和内容')
    return
  }
  submitting.value = true
  try {
    if (editing.value?.id) {
      await updateMemory(editing.value.id, form)
      toast.success('更新成功')
    } else {
      await addMemory(form)
      toast.success('创建成功')
    }
    dialogVisible.value = false
    load()
  } finally {
    submitting.value = false
  }
}

async function handleDisable(id: number) {
  if (!await confirm({ title: '禁用记忆', message: '禁用后不会再参与语义召回。', confirmText: '确认禁用' })) return
  await disableMemory(id)
  toast.success('已禁用')
  load()
}

async function handleDelete(id: number) {
  if (!await confirm({ title: '删除记忆', message: '确定删除该记忆吗？', confirmText: '删除', danger: true })) return
  await deleteMemory(id)
  toast.success('删除成功')
  load()
}

function typeLabel(type: string) {
  return memoryTypeOptions.find(o => o.value === type)?.label || type
}

function scopeLabel(scope: string) {
  return scopeTypeOptions.find(o => o.value === scope)?.label || scope
}

function confidenceText(value?: number) {
  return `置信度 ${Math.round((value ?? 1) * 100)}%`
}
</script>
