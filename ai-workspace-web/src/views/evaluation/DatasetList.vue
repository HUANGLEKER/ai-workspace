<template>
  <PageShell>
    <PageHeader title="评测工作区" description="管理数据集、用例与实验，并在同一工作流中查看结果。">
      <template #actions><AppButton variant="primary" :icon="Plus" @click="showCreateDialog = true">创建数据集</AppButton></template>
    </PageHeader>
    <AppTabs model-value="datasets" :tabs="tabs" @change="navigate" />
    <SplitWorkspace :aside-open="false">
      <template #main>
        <ContentSection title="数据集" description="选择数据集后在侧边上下文直接维护评测用例。">
          <div v-if="datasetError" role="alert" class="rounded-panel border border-danger/30 bg-danger/5 p-5 text-sm text-danger">{{ datasetError }}<AppButton class="ml-3" size="sm" @click="loadDatasets">重试</AppButton></div>
          <AppTable v-else :columns="datasetColumns" :data="datasets" :loading="loading" empty-text="暂无数据集">
            <template #cell-name="{ row }"><strong>{{ row.name }}</strong></template>
            <template #cell-datasetType="{ row }"><AppTag variant="info">{{ row.datasetType }}</AppTag></template>
            <template #cell-createTime="{ row }">{{ formatTime(row.createTime) }}</template>
            <template #cell-actions="{ row }"><AppButton size="sm" :aria-label="`管理用例：${row.name}`" @click="openCases(row)">管理用例</AppButton></template>
          </AppTable>
          <AppPagination v-if="total > page.size" v-model:page="page.page" v-model:size="page.size" :total="total" class="mt-4" @change="loadDatasets" />
        </ContentSection>
      </template>
    </SplitWorkspace>

    <ContextPanel :open="Boolean(selectedDataset)" :title="selectedDataset ? `${selectedDataset.name} · 用例` : '用例'" mode="overlay" :show-pin="false" @close="closeCases">
      <div class="mb-4 flex items-start justify-between gap-3"><p class="text-sm leading-6 text-ink-muted">输入、期望输出和参考答案按原内容保存。</p><AppButton size="sm" :icon="Plus" @click="showCaseDialog = true">添加用例</AppButton></div>
      <div v-if="caseError" role="alert" class="rounded-panel border border-danger/30 bg-danger/5 p-4 text-sm text-danger">{{ caseError }}<AppButton class="ml-2" size="sm" @click="retryCases">重试</AppButton></div>
      <AppTable v-else :columns="caseColumns" :data="cases" :loading="caseLoading" empty-text="暂无用例">
        <template #cell-id="{ row }">#{{ row.id }}</template><template #cell-input="{ row }"><span class="block max-w-64 truncate font-mono text-xs">{{ row.input }}</span></template>
      </AppTable>
    </ContextPanel>

    <AppDialog v-model="showCreateDialog" title="创建数据集">
      <AppFormItem label="名称" required><AppInput v-model="datasetForm.name" /></AppFormItem><AppFormItem label="类型"><AppSelect v-model="datasetForm.datasetType" :options="typeOptions" /></AppFormItem><AppFormItem label="描述"><AppTextarea v-model="datasetForm.description" :rows="3" /></AppFormItem>
      <template #footer><AppButton @click="showCreateDialog = false">取消</AppButton><AppButton variant="primary" :loading="workspace.isSubmitting('dataset')" @click="createDataset">保存</AppButton></template>
    </AppDialog>
    <AppDialog v-model="showCaseDialog" title="添加评测用例" width="640px">
      <AppFormItem label="输入" required><AppTextarea v-model="caseForm.input" :rows="4" class="font-mono" /></AppFormItem><AppFormItem label="期望输出"><AppTextarea v-model="caseForm.expectedOutput" :rows="3" /></AppFormItem><AppFormItem label="参考答案"><AppTextarea v-model="caseForm.referenceAnswer" :rows="3" /></AppFormItem><AppFormItem label="标签 JSON"><AppInput v-model="caseForm.tags" /></AppFormItem>
      <template #footer><AppButton @click="showCaseDialog = false">取消</AppButton><AppButton variant="primary" :loading="workspace.isSubmitting('case')" @click="createCase">保存</AppButton></template>
    </AppDialog>
  </PageShell>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Plus } from 'lucide-vue-next'
import ContextPanel from '@/layout/components/ContextPanel.vue'
import { addEvalCase, addEvalDataset, getEvalCases, getEvalDatasets, type EvalCase, type EvalDataset } from '@/api/eval'
import { AppButton, AppDialog, AppFormItem, AppInput, AppPagination, AppSelect, AppTable, AppTabs, AppTag, AppTextarea, ContentSection, PageHeader, PageShell, SplitWorkspace, toast, type TableColumn } from '@/components/ui'
import { casePayload, createEvaluationWorkspace, datasetPayload } from './workspace'

const router = useRouter(), workspace = createEvaluationWorkspace()
const tabs = [{ name: 'datasets', label: '数据集' }, { name: 'experiments', label: '实验' }], typeOptions = ['prompt','rag','agent','workflow'].map(value => ({ label: value.toUpperCase(), value }))
const datasetColumns: TableColumn[] = [{ key:'name',label:'名称' },{ key:'datasetType',label:'类型',width:'110px'},{ key:'description',label:'描述'},{ key:'createTime',label:'创建时间',width:'180px'},{ key:'actions',label:'操作',width:'120px' }]
const caseColumns: TableColumn[] = [{ key:'id',label:'ID',width:'70px'},{ key:'input',label:'输入'},{ key:'expectedOutput',label:'期望输出'},{ key:'referenceAnswer',label:'参考答案' }]
const loading=ref(false), caseLoading=ref(false), datasetError=ref(''), caseError=ref(''), datasets=ref<EvalDataset[]>([]), cases=ref<EvalCase[]>([]), total=ref(0)
const selectedDataset=ref<EvalDataset|null>(null), showCreateDialog=ref(false), showCaseDialog=ref(false), page=reactive({page:1,size:20})
const datasetForm=reactive({name:'',datasetType:'rag',description:''}), caseForm=reactive({input:'{"question":""}',expectedOutput:'',referenceAnswer:'',tags:''})
onMounted(loadDatasets); onBeforeUnmount(workspace.dispose)
function navigate(tab:string){ router.push(tab==='experiments'?'/evaluation/experiment':'/evaluation/dataset') }
function message(error:unknown){ return error instanceof Error ? error.message : '请求失败，请稍后重试' }
function formatTime(value:number){ return value ? new Date(value).toLocaleString() : '—' }
async function loadDatasets(){ const ticket=workspace.begin('datasets'); loading.value=true; datasetError.value=''; try{const res=await getEvalDatasets(page);if(workspace.isCurrent(ticket)){datasets.value=res.records;total.value=res.total}}catch(e){if(workspace.isCurrent(ticket))datasetError.value=message(e)}finally{if(workspace.isCurrent(ticket))loading.value=false} }
async function openCases(dataset:EvalDataset){ selectedDataset.value=dataset; cases.value=[]; await loadCases(dataset.id) }
function closeCases(){ selectedDataset.value=null; workspace.begin('cases'); cases.value=[]; caseError.value='' }
function retryCases(){ if(selectedDataset.value) loadCases(selectedDataset.value.id) }
async function loadCases(id:number){const ticket=workspace.begin('cases',id);caseLoading.value=true;caseError.value='';try{const res=await getEvalCases(id,{page:1,size:100});if(workspace.isCurrent(ticket)&&selectedDataset.value?.id===id)cases.value=res.records}catch(e){if(workspace.isCurrent(ticket))caseError.value=message(e)}finally{if(workspace.isCurrent(ticket))caseLoading.value=false}}
async function createDataset(){if(!datasetForm.name.trim()){toast.warning('请填写数据集名称');return}const task=workspace.runMutation('dataset',()=>addEvalDataset(datasetPayload(datasetForm)));if(!task)return;try{await task;if(!workspace.isAlive())return;showCreateDialog.value=false;Object.assign(datasetForm,{name:'',datasetType:'rag',description:''});toast.success('数据集已创建');await loadDatasets()}catch{if(workspace.isAlive())toast.error('创建失败，请重试')}}
async function createCase(){const dataset=selectedDataset.value;if(!dataset||!caseForm.input.trim()){toast.warning('请填写用例输入');return}const task=workspace.runMutation('case',()=>addEvalCase(casePayload({datasetId:dataset.id,...caseForm})));if(!task)return;try{await task;if(!workspace.isAlive())return;showCaseDialog.value=false;Object.assign(caseForm,{input:'{"question":""}',expectedOutput:'',referenceAnswer:'',tags:''});toast.success('用例已添加');if(selectedDataset.value?.id===dataset.id)await loadCases(dataset.id)}catch{if(workspace.isAlive())toast.error('添加失败，请重试')}}
</script>
