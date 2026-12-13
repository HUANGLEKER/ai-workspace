<template>
  <PageShell>
    <div class="mb-6">
      <h1 class="text-2xl font-bold tracking-tight text-ink">调用观测</h1>
      <p class="mt-1 text-sm text-ink-muted">统一查看 LLM 调用、成本、审计与系统监控</p>

      <div class="mt-6 flex flex-wrap items-center justify-between gap-4">
        <AppTabs :tabs="tabs" :model-value="activeTab" @change="selectTab" />
        <div class="flex items-center gap-2">
          <AppButton :icon="RefreshCw" @click="refreshAll">刷新当前视图</AppButton>
          <AppButton v-if="isAdmin && activeTab === 'cost'" variant="primary" :icon="Plus" @click="openPriceDialog()">新增价格</AppButton>
        </div>
      </div>
    </div>

    <div class="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-zinc-50/50 p-3 dark:bg-zinc-900/50">
      <AppInput v-model="filters.from" type="date" class="w-40" />
      <span class="text-zinc-400">至</span>
      <AppInput v-model="filters.to" type="date" class="w-40" />

      <template v-if="activeTab === 'calls'">
        <div class="mx-1 hidden h-5 w-px bg-line sm:block"></div>
        <AppSelect v-model="filters.module" :options="moduleOptions" class="w-36" />
        <AppSelect v-model="filters.status" :options="statusOptions" class="w-36" />
      </template>

      <div class="mx-1 hidden h-5 w-px bg-line sm:block"></div>
      <AppButton size="sm" @click="refreshAll">应用筛选</AppButton>
      <span class="ml-auto hidden text-xs text-ink-muted xl:inline-block">日期条件作用于全部 Tab。</span>
    </div>

    <template v-if="activeTab === 'overview'">
      <ResourceState :request="summaryRequest" retry-label="重试概览" @retry="loadSummary" />
      <div v-if="!summaryRequest.error.value" class="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <MetricCard label="调用次数" :value="summary.totalCalls" :icon="Activity" />
        <p v-if="summary.unknownCalls" class="text-sm text-ink-muted">{{ summary.unknownCalls }} 次调用的用量或价格不完整，Token 和成本仅包含已知部分。</p>
        <MetricCard label="Token" :value="formatNumber(summary.totalTokens)" :icon="Hash" />
        <MetricCard label="估算成本" :value="formatCost(summary.totalCost)" :icon="DollarSign" />
        <MetricCard label="平均延迟" :value="`${summary.avgLatency.toFixed(0)} ms`" :icon="Clock" />
        <MetricCard label="错误率" :value="formatPercent(summary.errorRate)" :icon="AlertTriangle" />
      </div>
      <ContentSection title="按模块" class="mt-4"><div class="grid gap-3 md:grid-cols-2"><div v-for="row in summary.byModule" :key="row.module" class="rounded-control border border-line p-3 text-sm">{{ row.module }} · {{ row.totalCalls }} 次 · {{ formatCost(row.totalCost) }}</div><AppEmpty v-if="!summary.byModule.length && !summaryRequest.loading.value" description="暂无模块数据"/></div></ContentSection>
    </template>
    <ContentSection v-else-if="activeTab === 'calls'" title="调用日志" description="点击详情查看 request / trace 与错误信息。"><ResourceState :request="callsRequest" retry-label="重试调用日志" @retry="loadCalls"/><div class="overflow-x-auto"><AppTable class="min-w-[70rem]" :columns="callColumns" :data="calls" :loading="callsRequest.loading.value"><template #cell-totalTokens="{row}">{{ row.totalTokens ?? '未采集' }}</template><template #cell-status="{row}"><AppTag :variant="row.status === 'SUCCESS' ? 'success' : 'danger'">{{ localizeStatus(row.status) }}</AppTag></template><template #cell-cost="{row}"><CostBadge :cost="row.cost" :currency="row.currency" :total-tokens="row.totalTokens"/></template><template #cell-createTime="{row}">{{ formatTime(row.createTime) }}</template><template #cell-actions="{row}"><AppButton size="sm" variant="ghost" @click="selectedCall = row">详情</AppButton></template></AppTable></div><AppPagination v-model:page="page" v-model:size="size" :total="total" @change="loadCalls"/></ContentSection>
    <template v-else-if="activeTab === 'cost'"><ContentSection title="模型排名"><ResourceState :request="rankingRequest" retry-label="重试排名" @retry="loadRanking"/><div v-for="row in ranking" :key="row.modelName" class="border-b border-line py-3 text-sm">{{ row.modelName }} · {{ formatCost(row.totalCost) }}{{ row.unknownCalls ? "（部分数据缺失）" : "" }} · {{ formatPercent(row.errorRate) }}</div></ContentSection><ContentSection title="模型价格" class="mt-4"><ResourceState :request="pricesRequest" retry-label="重试价格" @retry="loadPrices"/><div class="overflow-x-auto"><AppTable class="min-w-[48rem]" :columns="priceColumns" :data="prices" :loading="pricesRequest.loading.value"><template #cell-actions="{row}"><AppButton v-if="isAdmin" size="sm" variant="ghost" @click="openPriceDialog(row)">编辑</AppButton></template></AppTable></div></ContentSection></template>
    <ContentSection v-else title="审计日志"><ResourceState :request="auditRequest" retry-label="重试审计日志" @retry="loadAudit"/><div class="overflow-x-auto"><AppTable class="min-w-[64rem]" :columns="auditColumns" :data="audits" :loading="auditRequest.loading.value"><template #cell-actions="{row}"><AppButton size="sm" variant="ghost" @click="selectedAudit = row">详情</AppButton></template></AppTable></div><AppPagination v-model:page="auditPage" v-model:size="auditSize" :total="auditTotal" @change="loadAudit"/></ContentSection>

    <ContextPanel :open="!!selectedCall || !!selectedAudit" :title="selectedCall ? '调用详情' : '审计详情'" mode="overlay" :show-pin="false" @close="closeDetail"><dl class="space-y-3 break-all text-sm"><template v-if="selectedCall"><dt class="text-ink-muted">Request ID</dt><dd>{{ selectedCall.requestId || '-' }}</dd><dt class="text-ink-muted">Trace ID</dt><dd>{{ selectedCall.traceId || '-' }}</dd><dt class="text-ink-muted">时间</dt><dd>{{ formatTime(selectedCall.createTime) }}</dd><dt class="text-ink-muted">错误</dt><dd>{{ selectedCall.errorMsg || '-' }}</dd></template><template v-else-if="selectedAudit"><dt class="text-ink-muted">Request ID</dt><dd>{{ selectedAudit.requestId || '-' }}</dd><dt class="text-ink-muted">详情</dt><dd>{{ selectedAudit.detail || '-' }}</dd></template></dl></ContextPanel>
    <AppDialog v-model="dialogOpen" :title="editingPrice ? '编辑模型价格' : '新增模型价格'" @close="resetPrice"><div class="space-y-3"><AppFormItem label="供应商"><AppInput v-model="priceForm.provider"/></AppFormItem><AppFormItem label="模型"><AppInput v-model="priceForm.modelName"/></AppFormItem><AppFormItem label="输入单价 / 1K"><AppInput v-model="priceForm.inputPricePer1k" type="number"/></AppFormItem><AppFormItem label="输出单价 / 1K"><AppInput v-model="priceForm.outputPricePer1k" type="number"/></AppFormItem><AppFormItem label="币种"><AppInput v-model="priceForm.currency"/></AppFormItem></div><template #footer><AppButton @click="dialogOpen=false">取消</AppButton><AppButton :loading="saving" @click="submitPrice">保存</AppButton></template></AppDialog>
  </PageShell>
</template>

<script setup lang="ts">
import { localizeStatus } from '@/locales/zh-CN'
import { computed, defineComponent, h, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { Activity, AlertTriangle, Clock, DollarSign, Hash, Plus, RefreshCw } from 'lucide-vue-next'
import { getCostSummary,getModelRanking,listModelPrices,pageAuditLogs,pageLLMCallLogs,saveModelPrice,type AuditLog,type CostSummary,type CostSummaryBucket,type LLMCallLog,type ModelPrice } from '@/api/observability'
import { useAuthStore } from '@/stores/auth'
import { AppButton,AppDialog,AppEmpty,AppFormItem,AppInput,AppPagination,AppSelect,AppTable,AppTabs,AppTag,ContentSection,CostBadge,MetricCard,PageShell,toast,type TableColumn } from '@/components/ui'
import ContextPanel from '@/layout/components/ContextPanel.vue'
import { createLatestResource,localDateKey,localDateRange,toModelPricePayload } from './workspace'
import { createMutationGuard } from '@/views/extensions/workspace'

const route=useRoute(), router=useRouter(), {isAdmin}=storeToRefs(useAuthStore())
const tabs=[{label:'概览',name:'overview'},{label:'调用',name:'calls'},{label:'成本',name:'cost'},{label:'审计',name:'audit'},{label:'监控',name:'monitor'}]
const activeTab=computed(()=>['overview','calls','cost','audit'].includes(String(route.query.tab))?String(route.query.tab):'overview')
const selectTab=(value:string|number)=>value==='monitor'?router.push('/monitor'):router.replace({query:{...route.query,tab:String(value)}})
const today=localDateKey(), filters=reactive({from:today,to:today,module:'all',status:'all'})
const moduleOptions=[{label:'全部模块',value:'all'},{label:'Chat 对话',value:'chat'},{label:'RAG 检索',value:'rag'},{label:'Agent 智能体',value:'agent'},{label:'Workflow 工作流',value:'workflow'}],statusOptions=[{label:'全部状态',value:'all'},{label:'成功',value:'SUCCESS'},{label:'失败',value:'FAILED'}]
const emptySummary:CostSummary={totalCalls:0,errorCalls:0,totalTokens:0,totalCost:0,avgLatency:0,errorRate:0,successRate:0,byDate:[],byModel:[],byModule:[]}
const summary=ref(emptySummary),ranking=ref<CostSummaryBucket[]>([]),calls=ref<LLMCallLog[]>([]),audits=ref<AuditLog[]>([]),prices=ref<ModelPrice[]>([])
const summaryRequest=createLatestResource<CostSummary>(),rankingRequest=createLatestResource<CostSummaryBucket[]>(),callsRequest=createLatestResource<Awaited<ReturnType<typeof pageLLMCallLogs>>>(),auditRequest=createLatestResource<Awaited<ReturnType<typeof pageAuditLogs>>>(),pricesRequest=createLatestResource<ModelPrice[]>()
const priceMutations=createMutationGuard()
const page=ref(1),size=ref(10),total=ref(0),auditPage=ref(1),auditSize=ref(10),auditTotal=ref(0)
const loadSummary=()=>summaryRequest.run(()=>getCostSummary({...localDateRange(filters.from,filters.to)}),v=>summary.value=v)
const loadRanking=()=>rankingRequest.run(()=>getModelRanking({...localDateRange(filters.from,filters.to)}),v=>ranking.value=v)
const loadCalls=()=>callsRequest.run(()=>pageLLMCallLogs({page:page.value,size:size.value,...localDateRange(filters.from,filters.to),module:filters.module==='all'?undefined:filters.module,status:filters.status==='all'?undefined:filters.status}),v=>{calls.value=v.records;total.value=v.total})
const loadAudit=()=>auditRequest.run(()=>pageAuditLogs({page:auditPage.value,size:auditSize.value,...localDateRange(filters.from,filters.to)}),v=>{audits.value=v.records;auditTotal.value=v.total})
const loadPrices=()=>pricesRequest.run(listModelPrices,v=>prices.value=v)
const refreshAll=()=>{ if(activeTab.value==='overview')loadSummary(); else if(activeTab.value==='calls')loadCalls(); else if(activeTab.value==='cost'){loadRanking();loadPrices()} else loadAudit() }
const selectedCall=ref<LLMCallLog|null>(null),selectedAudit=ref<AuditLog|null>(null),closeDetail=()=>{selectedCall.value=null;selectedAudit.value=null}
const dialogOpen=ref(false),editingPrice=ref<ModelPrice|null>(null),saving=ref(false),priceForm=reactive({provider:'',modelName:'',inputPricePer1k:'0',outputPricePer1k:'0',currency:'USD'})
const resetPrice=()=>{editingPrice.value=null;Object.assign(priceForm,{provider:'',modelName:'',inputPricePer1k:'0',outputPricePer1k:'0',currency:'USD'})}
const openPriceDialog=(row?:ModelPrice)=>{resetPrice();if(row){editingPrice.value=row;Object.assign(priceForm,{provider:row.provider,modelName:row.modelName,inputPricePer1k:String(row.inputPricePer1k),outputPricePer1k:String(row.outputPricePer1k),currency:row.currency})}dialogOpen.value=true}
const submitPrice=async()=>{await priceMutations.run('price:save',async(ticket)=>{saving.value=true;try{await saveModelPrice(toModelPricePayload({provider:priceForm.provider,modelName:priceForm.modelName,inputPricePer1k:Number(priceForm.inputPricePer1k),outputPricePer1k:Number(priceForm.outputPricePer1k),currency:priceForm.currency}));if(!ticket.isActive())return;dialogOpen.value=false;toast.success('模型价格已保存');loadPrices();loadSummary()}catch(e){if(ticket.isActive())toast.error(e instanceof Error?e.message:'保存失败')}finally{if(ticket.isActive())saving.value=false}})}
const callColumns:TableColumn[]=[{key:'module',label:'模块'},{key:'modelName',label:'模型'},{key:'status',label:'状态'},{key:'totalTokens',label:'Token'},{key:'latencyMs',label:'延迟(ms)'},{key:'cost',label:'成本'},{key:'createTime',label:'时间'},{key:'actions',label:'操作'}],priceColumns:TableColumn[]=[{key:'provider',label:'供应商'},{key:'modelName',label:'模型'},{key:'inputPricePer1k',label:'输入/1K'},{key:'outputPricePer1k',label:'输出/1K'},{key:'currency',label:'币种'},{key:'actions',label:'操作'}],auditColumns:TableColumn[]=[{key:'action',label:'操作'},{key:'resourceType',label:'资源'},{key:'ip',label:'IP'},{key:'requestId',label:'Request'},{key:'createTime',label:'时间'},{key:'actions',label:'操作'}]
const ResourceState=defineComponent({props:{request:{type:Object,required:true},retryLabel:{type:String,required:true}},emits:['retry'],setup(p,{emit}){return()=>p.request.error.value?h('div',{role:'alert',class:'mb-3 rounded-control border border-danger/30 bg-danger/5 p-3 text-sm text-danger'},[p.request.error.value,' ',h(AppButton,{size:'sm',variant:'ghost',onClick:()=>emit('retry')},()=>p.retryLabel)]):null}})
const formatNumber=(v:number)=>new Intl.NumberFormat('zh-CN').format(v||0),formatCost=(v:number)=>`USD ${(v||0).toFixed(6)}`,formatPercent=(v:number)=>`${((v||0)*100).toFixed(2)}%`
const formatTime=(value?:string)=>value?new Date(value).toLocaleString('zh-CN'):'-'
onMounted(refreshAll);watch(activeTab, refreshAll);onUnmounted(()=>{[summaryRequest,rankingRequest,callsRequest,auditRequest,pricesRequest].forEach(r=>r.invalidate());priceMutations.invalidate()})
</script>
