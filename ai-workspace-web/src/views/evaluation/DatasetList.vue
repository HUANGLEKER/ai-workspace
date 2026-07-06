<template>
  <div class="h-full flex flex-col p-6 space-y-6">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-bold text-gray-900 dark:text-white">评测数据集</h1>
      <button 
        @click="showCreateDialog = true"
        class="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">
        创建数据集
      </button>
    </div>

    <div class="flex-1 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
      <div v-if="loading" class="p-8 text-center text-gray-500">加载中...</div>
      <div v-else-if="datasets.length === 0" class="p-8 text-center text-gray-500">暂无数据集</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="bg-gray-50 dark:bg-gray-900/50 border-b border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400">
              <th class="p-4 font-medium">名称</th>
              <th class="p-4 font-medium">类型</th>
              <th class="p-4 font-medium">描述</th>
              <th class="p-4 font-medium">创建时间</th>
              <th class="p-4 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in datasets" :key="item.id" class="border-b border-gray-100 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-800/50">
              <td class="p-4 font-medium text-gray-900 dark:text-white">{{ item.name }}</td>
              <td class="p-4"><span class="px-2 py-1 text-xs rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">{{ item.datasetType }}</span></td>
              <td class="p-4 text-gray-500 truncate max-w-[200px]">{{ item.description }}</td>
              <td class="p-4 text-gray-500">{{ new Date(item.createTime).toLocaleString() }}</td>
              <td class="p-4">
                <button class="text-blue-600 hover:underline" @click="openCases(item)">管理用例</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="selectedDataset" class="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
      <div class="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
        <div>
          <div class="font-semibold text-gray-900 dark:text-white">用例管理：{{ selectedDataset.name }}</div>
          <div class="text-sm text-gray-500">输入、期望输出和参考答案均按 JSON/文本原样保存</div>
        </div>
        <button class="px-3 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700" @click="showCaseDialog = true">添加用例</button>
      </div>
      <div v-if="caseLoading" class="p-6 text-center text-gray-500">加载中...</div>
      <table v-else class="w-full text-left border-collapse">
        <thead>
          <tr class="bg-gray-50 dark:bg-gray-900/50 border-b border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400">
            <th class="p-4 font-medium">ID</th>
            <th class="p-4 font-medium">输入</th>
            <th class="p-4 font-medium">期望输出</th>
            <th class="p-4 font-medium">参考答案</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="cases.length === 0">
            <td colspan="4" class="p-6 text-center text-gray-500">暂无用例</td>
          </tr>
          <tr v-for="item in cases" :key="item.id" class="border-b border-gray-100 dark:border-gray-700/50">
            <td class="p-4 text-gray-500">#{{ item.id }}</td>
            <td class="p-4 text-gray-700 dark:text-gray-200 max-w-xs truncate">{{ item.input }}</td>
            <td class="p-4 text-gray-500 max-w-xs truncate">{{ item.expectedOutput || '-' }}</td>
            <td class="p-4 text-gray-500 max-w-xs truncate">{{ item.referenceAnswer || '-' }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="showCreateDialog" class="fixed inset-0 z-[8000] flex items-center justify-center bg-black/40">
      <div class="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900">
        <h2 class="text-lg font-semibold text-gray-900 dark:text-white">创建数据集</h2>
        <div class="mt-4 space-y-3">
          <input v-model="datasetForm.name" class="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-800 dark:text-white" placeholder="名称" />
          <select v-model="datasetForm.datasetType" class="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-800 dark:text-white">
            <option value="prompt">Prompt</option>
            <option value="rag">RAG</option>
            <option value="agent">Agent</option>
            <option value="workflow">Workflow</option>
          </select>
          <textarea v-model="datasetForm.description" class="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-800 dark:text-white" rows="3" placeholder="描述" />
        </div>
        <div class="mt-5 flex justify-end gap-2">
          <button class="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg dark:text-gray-300 dark:hover:bg-gray-800" @click="showCreateDialog = false">取消</button>
          <button class="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700" @click="createDataset">保存</button>
        </div>
      </div>
    </div>

    <div v-if="showCaseDialog && selectedDataset" class="fixed inset-0 z-[8000] flex items-center justify-center bg-black/40">
      <div class="w-full max-w-xl rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900">
        <h2 class="text-lg font-semibold text-gray-900 dark:text-white">添加评测用例</h2>
        <div class="mt-4 space-y-3">
          <textarea v-model="caseForm.input" class="w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" rows="4" placeholder='{"question":"..."}' />
          <textarea v-model="caseForm.expectedOutput" class="w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" rows="3" placeholder='{"answer":"..."}（可选）' />
          <textarea v-model="caseForm.referenceAnswer" class="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-800 dark:text-white" rows="3" placeholder="参考答案（可选，填写后用 LLM-as-a-judge）" />
          <input v-model="caseForm.tags" class="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-800 dark:text-white" placeholder='标签 JSON，如 ["baseline"]（可选）' />
        </div>
        <div class="mt-5 flex justify-end gap-2">
          <button class="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg dark:text-gray-300 dark:hover:bg-gray-800" @click="showCaseDialog = false">取消</button>
          <button class="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700" @click="createCase">保存</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { addEvalCase, addEvalDataset, getEvalCases, getEvalDatasets, type EvalCase, type EvalDataset } from '@/api/eval'

const loading = ref(false)
const datasets = ref<EvalDataset[]>([])
const showCreateDialog = ref(false)
const showCaseDialog = ref(false)
const selectedDataset = ref<EvalDataset | null>(null)
const caseLoading = ref(false)
const cases = ref<EvalCase[]>([])
const datasetForm = ref({ name: '', datasetType: 'rag', description: '' })
const caseForm = ref({ input: '{"question":""}', expectedOutput: '', referenceAnswer: '', tags: '' })

const loadDatasets = async () => {
  loading.value = true
  try {
    const res = await getEvalDatasets({ page: 1, size: 50 })
    datasets.value = res.records
  } catch (err) {
    console.error(err)
  } finally {
    loading.value = false
  }
}

const createDataset = async () => {
  if (!datasetForm.value.name.trim()) return
  await addEvalDataset(datasetForm.value)
  showCreateDialog.value = false
  datasetForm.value = { name: '', datasetType: 'rag', description: '' }
  await loadDatasets()
}

const openCases = async (dataset: EvalDataset) => {
  selectedDataset.value = dataset
  caseLoading.value = true
  try {
    const res = await getEvalCases(dataset.id, { page: 1, size: 100 })
    cases.value = res.records
  } finally {
    caseLoading.value = false
  }
}

const createCase = async () => {
  if (!selectedDataset.value || !caseForm.value.input.trim()) return
  await addEvalCase({
    datasetId: selectedDataset.value.id,
    input: caseForm.value.input,
    expectedOutput: caseForm.value.expectedOutput || undefined,
    referenceAnswer: caseForm.value.referenceAnswer || undefined,
    tags: caseForm.value.tags || undefined
  })
  showCaseDialog.value = false
  caseForm.value = { input: '{"question":""}', expectedOutput: '', referenceAnswer: '', tags: '' }
  await openCases(selectedDataset.value)
}

onMounted(() => {
  loadDatasets()
})
</script>
