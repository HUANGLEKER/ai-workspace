<template>
  <PageShell>
    <PageHeader :title="`评测报告 #${reportId || '—'}`" description="查看实验指标、逐用例输出与基线差异。"><template #actions><AppButton @click="router.push('/evaluation/experiment')">返回实验</AppButton></template></PageHeader>
    <AppTabs model-value="report" :tabs="tabs" @change="navigate" />
    <div v-if="reportError" role="alert" class="rounded-panel border border-danger/30 bg-danger/5 p-5 text-sm text-danger">{{ reportError }}<AppButton class="ml-3" size="sm" @click="loadReport">重试</AppButton></div>
    <AppLoading v-else-if="loading" />
    <template v-else-if="experiment">
      <ContentSection title="指标概览" description="由本次实验汇总结果生成。">
        <PageToolbar><AppInput v-model="baselineExperimentId" type="number" class="w-52" placeholder="基线实验 ID" /><AppButton variant="primary" :loading="comparing" @click="compareReport">对比</AppButton></PageToolbar>
        <div v-if="compareError" role="alert" class="mb-4 rounded-panel border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{{ compareError }}</div>
        <div v-if="compareResult" class="mb-4 rounded-panel border border-line bg-surface-raised p-4 text-sm text-ink">分数差值 {{ compareResult.scoreDelta.toFixed(4) }} · 延迟差值 {{ compareResult.latencyDeltaMs }} ms · 更优实验 #{{ compareResult.betterExperimentId }}</div>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"><EvalMetricCard label="平均得分" :value="parsedSummary?.average_score?.toFixed(2) || '0.00'" /><EvalMetricCard label="成功用例" :value="`${parsedSummary?.successful_cases || 0} / ${parsedSummary?.total_cases || 0}`" /><EvalMetricCard label="平均延迟" :value="`${parsedSummary?.average_latency_ms?.toFixed(0) || 0} ms`" /><EvalMetricCard label="总 Token" :value="parsedSummary?.total_tokens ?? '未采集'" /></div>
      </ContentSection>
      <ContentSection title="逐用例结果" description="输出与指标 JSON 均保留原始结构，表格可横向滚动。">
        <AppTable :columns="columns" :data="results" empty-text="暂无评测结果"><template #cell-caseId="{row}">#{{row.caseId}}</template><template #cell-score="{row}">{{row.score?.toFixed(2)||'0.00'}}</template><template #cell-output="{row}"><JsonViewer :value="row.output" /></template><template #cell-metrics="{row}"><JsonViewer :value="row.metrics" /></template></AppTable>
      </ContentSection>
    </template>
    <AppEmpty v-else description="没有可展示的评测报告" />
  </PageShell>
</template>
<script setup lang="ts">
import { computed,onBeforeUnmount,ref,watch } from 'vue'; import { useRoute,useRouter } from 'vue-router'; import { compareEvalExperiments,getEvalExperimentReport,type EvalCompareResult,type EvalExperiment,type EvalResult } from '@/api/eval'; import { AppButton,AppEmpty,AppInput,AppLoading,AppTable,AppTabs,ContentSection,EvalMetricCard,JsonViewer,PageHeader,PageShell,PageToolbar,toast,type TableColumn } from '@/components/ui'; import { createEvaluationWorkspace } from './workspace'
const route=useRoute(),router=useRouter(),workspace=createEvaluationWorkspace(),tabs=[{name:'datasets',label:'数据集'},{name:'experiments',label:'实验'},{name:'report',label:'当前报告'}]; const loading=ref(false),comparing=ref(false),reportError=ref(''),compareError=ref(''),experiment=ref<EvalExperiment|null>(null),results=ref<EvalResult[]>([]),baselineExperimentId=ref(''),compareResult=ref<EvalCompareResult|null>(null); const reportId=computed(()=>Number(route.params.id)||0); const columns:TableColumn[]=[{key:'caseId',label:'用例 ID',width:'100px'},{key:'score',label:'得分',width:'90px'},{key:'output',label:'输出'},{key:'metrics',label:'指标 JSON'},{key:'latencyMs',label:'延迟(ms)',width:'110px'}]
const parsedSummary=computed<Record<string,number | null>|null>(()=>{if(!experiment.value?.summary)return null;try{return JSON.parse(experiment.value.summary)}catch{return null}}); watch(reportId,()=>{workspace.begin('compare',`route:${reportId.value}`);experiment.value=null;results.value=[];compareResult.value=null;compareError.value='';baselineExperimentId.value='';comparing.value=false;loadReport()},{immediate:true});onBeforeUnmount(workspace.dispose)
function navigate(tab:string){router.push(tab==='datasets'?'/evaluation/dataset':tab==='experiments'?'/evaluation/experiment':route.fullPath)} function msg(e:unknown){return e instanceof Error?e.message:'请求失败，请稍后重试'}
async function loadReport(){const id=reportId.value;if(!id){reportError.value='无效的实验 ID';return}const ticket=workspace.begin('report',id);loading.value=true;reportError.value='';try{const report=await getEvalExperimentReport(id);if(workspace.isCurrent(ticket)&&reportId.value===id){experiment.value=report.experiment;results.value=report.results}}catch(e){if(workspace.isCurrent(ticket))reportError.value=msg(e)}finally{if(workspace.isCurrent(ticket))loading.value=false}}
async function compareReport(){const id=reportId.value,baselineId=Number(baselineExperimentId.value);if(!id||baselineId<=0){toast.warning('请输入有效的基线实验 ID');return}const mutationKey=`compare:${id}:${baselineId}`;if(workspace.isSubmitting(mutationKey))return;const ticket=workspace.begin('compare',`${id}:${baselineId}`);compareResult.value=null;compareError.value='';const task=workspace.runMutation(mutationKey,()=>compareEvalExperiments(id,baselineId));if(!task)return;comparing.value=true;try{const result=await task;if(workspace.isCurrent(ticket)&&reportId.value===id&&Number(baselineExperimentId.value)===baselineId)compareResult.value=result}catch(e){if(workspace.isCurrent(ticket)&&reportId.value===id&&Number(baselineExperimentId.value)===baselineId)compareError.value=msg(e)}finally{if(workspace.isCurrent(ticket))comparing.value=false}}
</script>
