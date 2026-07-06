<template>
  <div class="h-full flex flex-col p-6 space-y-6">
    <div class="flex items-center space-x-4">
      <button @click="$router.back()" class="p-2 text-gray-500 hover:bg-gray-100 rounded-lg dark:hover:bg-gray-800">
        &larr; 返回
      </button>
      <h1 class="text-2xl font-bold text-gray-900 dark:text-white">评测报告 #{{ $route.params.id }}</h1>
    </div>

    <div v-if="loading" class="p-8 text-center text-gray-500">加载中...</div>
    <template v-else-if="experiment">
      <div class="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 flex items-center gap-3">
        <input v-model.number="baselineExperimentId" type="number" min="1" class="w-52 rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-900 dark:text-white" placeholder="基线实验 ID" />
        <button class="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700" @click="compareReport">对比</button>
        <div v-if="compareResult" class="text-sm text-gray-600 dark:text-gray-300">
          分数差值
          <span :class="compareResult.scoreDelta >= 0 ? 'text-green-600' : 'text-red-600'" class="font-semibold">
            {{ compareResult.scoreDelta.toFixed(4) }}
          </span>
          ，更优实验 #{{ compareResult.betterExperimentId }}
        </div>
      </div>

      <div class="grid grid-cols-4 gap-6">
        <div class="bg-white dark:bg-gray-800 p-6 rounded-xl border border-gray-200 dark:border-gray-700">
          <div class="text-sm text-gray-500 mb-2">平均得分</div>
          <div class="text-3xl font-bold text-blue-600">{{ parsedSummary?.average_score?.toFixed(2) || '0.00' }}</div>
        </div>
        <div class="bg-white dark:bg-gray-800 p-6 rounded-xl border border-gray-200 dark:border-gray-700">
          <div class="text-sm text-gray-500 mb-2">成功用例数</div>
          <div class="text-3xl font-bold text-green-600">{{ parsedSummary?.successful_cases || 0 }} / {{ parsedSummary?.total_cases || 0 }}</div>
        </div>
        <div class="bg-white dark:bg-gray-800 p-6 rounded-xl border border-gray-200 dark:border-gray-700">
          <div class="text-sm text-gray-500 mb-2">平均延迟 (ms)</div>
          <div class="text-3xl font-bold text-orange-600">{{ parsedSummary?.average_latency_ms?.toFixed(0) || 0 }}</div>
        </div>
        <div class="bg-white dark:bg-gray-800 p-6 rounded-xl border border-gray-200 dark:border-gray-700">
          <div class="text-sm text-gray-500 mb-2">总消耗 Tokens</div>
          <div class="text-3xl font-bold text-purple-600">{{ parsedSummary?.total_tokens || 0 }}</div>
        </div>
      </div>

      <div class="flex-1 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden flex flex-col">
        <div class="p-4 border-b border-gray-200 dark:border-gray-700 font-medium">详细结果</div>
        <div class="flex-1 overflow-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-gray-50 dark:bg-gray-900/50 border-b border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400">
                <th class="p-4 font-medium">用例 ID</th>
                <th class="p-4 font-medium">得分</th>
                <th class="p-4 font-medium">输出结果</th>
                <th class="p-4 font-medium">延迟 (ms)</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in results" :key="item.id" class="border-b border-gray-100 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-800/50">
                <td class="p-4 font-medium text-gray-900 dark:text-white">#{{ item.caseId }}</td>
                <td class="p-4 text-blue-600 font-bold">{{ item.score.toFixed(2) }}</td>
                <td class="p-4 text-gray-500 text-sm max-w-md truncate">{{ formatJson(item.output) }}</td>
                <td class="p-4 text-gray-500">{{ item.latencyMs }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { useRoute } from 'vue-router'
import { compareEvalExperiments, getEvalExperimentReport, type EvalCompareResult, type EvalExperiment, type EvalResult } from '@/api/eval'

const route = useRoute()
const loading = ref(false)
const experiment = ref<EvalExperiment | null>(null)
const results = ref<EvalResult[]>([])
const baselineExperimentId = ref<number | null>(null)
const compareResult = ref<EvalCompareResult | null>(null)

const parsedSummary = computed(() => {
  if (!experiment.value?.summary) return null
  try {
    return JSON.parse(experiment.value.summary)
  } catch (e) {
    return null
  }
})

const loadReport = async () => {
  const id = Number(route.params.id)
  if (!id) return
  
  loading.value = true
  try {
    const res = await getEvalExperimentReport(id)
    experiment.value = res.experiment
    results.value = res.results
  } catch (err) {
    console.error(err)
  } finally {
    loading.value = false
  }
}

const compareReport = async () => {
  const id = Number(route.params.id)
  if (!id || !baselineExperimentId.value) return
  compareResult.value = await compareEvalExperiments(id, baselineExperimentId.value)
}

const formatJson = (value: string) => {
  try {
    return JSON.stringify(JSON.parse(value), null, 0)
  } catch (e) {
    return value
  }
}

onMounted(() => {
  loadReport()
})
</script>
