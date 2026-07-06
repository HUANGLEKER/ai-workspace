<template>
  <div class="h-full flex flex-col p-6 space-y-6">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-bold text-gray-900 dark:text-white">评测实验</h1>
      <button 
        @click="showRunDialog = true"
        class="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">
        运行实验
      </button>
    </div>

    <div class="flex-1 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
      <div v-if="loading" class="p-8 text-center text-gray-500">加载中...</div>
      <div v-else-if="experiments.length === 0" class="p-8 text-center text-gray-500">暂无实验记录</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="bg-gray-50 dark:bg-gray-900/50 border-b border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400">
              <th class="p-4 font-medium">实验 ID</th>
              <th class="p-4 font-medium">状态</th>
              <th class="p-4 font-medium">数据集 ID</th>
              <th class="p-4 font-medium">评测目标</th>
              <th class="p-4 font-medium">创建时间</th>
              <th class="p-4 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in experiments" :key="item.id" class="border-b border-gray-100 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-800/50">
              <td class="p-4 font-medium text-gray-900 dark:text-white">#{{ item.id }}</td>
              <td class="p-4">
                <span class="px-2 py-1 text-xs rounded-full" 
                  :class="item.status === 'SUCCESS' ? 'bg-green-100 text-green-700' : (item.status === 'FAILED' ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-700')">
                  {{ item.status }}
                </span>
              </td>
              <td class="p-4 text-gray-500">{{ item.datasetId }}</td>
              <td class="p-4 text-gray-500">{{ item.targetType }} #{{ item.targetId }}</td>
              <td class="p-4 text-gray-500">{{ new Date(item.createTime).toLocaleString() }}</td>
              <td class="p-4">
                <router-link :to="'/evaluation/experiment/' + item.id" class="text-blue-600 hover:underline">查看报告</router-link>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="showRunDialog" class="fixed inset-0 z-[8000] flex items-center justify-center bg-black/40">
      <div class="w-full max-w-xl rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900">
        <h2 class="text-lg font-semibold text-gray-900 dark:text-white">运行评测实验</h2>
        <div class="mt-4 space-y-3">
          <select v-model.number="runForm.datasetId" class="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-800 dark:text-white">
            <option :value="0">选择数据集</option>
            <option v-for="dataset in datasets" :key="dataset.id" :value="dataset.id">
              #{{ dataset.id }} {{ dataset.name }} ({{ dataset.datasetType }})
            </option>
          </select>
          <select v-model="runForm.targetType" class="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-800 dark:text-white">
            <option value="prompt">Prompt</option>
            <option value="rag">RAG</option>
            <option value="agent">Agent</option>
            <option value="workflow">Workflow</option>
          </select>
          <input v-model.number="runForm.targetId" type="number" min="0" class="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-800 dark:text-white" placeholder="目标 ID" />
          <textarea v-model="runForm.config" class="w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white" rows="6" placeholder='{"prompt_template":"{{question}}","top_k":4}' />
        </div>
        <div class="mt-5 flex justify-end gap-2">
          <button class="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg dark:text-gray-300 dark:hover:bg-gray-800" @click="showRunDialog = false">取消</button>
          <button class="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50" :disabled="running" @click="runExperiment">
            {{ running ? '启动中...' : '启动实验' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { getEvalDatasets, getEvalExperiments, runEvalExperiment, type EvalDataset, type EvalExperiment } from '@/api/eval'

const loading = ref(false)
const experiments = ref<EvalExperiment[]>([])
const datasets = ref<EvalDataset[]>([])
const showRunDialog = ref(false)
const running = ref(false)
const runForm = ref({ datasetId: 0, targetType: 'rag', targetId: 0, config: '{"top_k":4}' })

const loadExperiments = async () => {
  loading.value = true
  try {
    const res = await getEvalExperiments(0, { page: 1, size: 50 })
    experiments.value = res.records
  } catch (err) {
    console.error(err)
  } finally {
    loading.value = false
  }
}

const loadDatasets = async () => {
  const res = await getEvalDatasets({ page: 1, size: 100 })
  datasets.value = res.records
}

const runExperiment = async () => {
  if (!runForm.value.datasetId || !runForm.value.targetType || !runForm.value.targetId) return
  running.value = true
  try {
    await runEvalExperiment(runForm.value)
    showRunDialog.value = false
    await loadExperiments()
  } finally {
    running.value = false
  }
}

onMounted(() => {
  loadExperiments()
  loadDatasets()
})
</script>
