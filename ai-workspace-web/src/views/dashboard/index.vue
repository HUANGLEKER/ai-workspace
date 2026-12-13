<template>
  <PageShell gap="lg" class="dashboard-page">
    <PageHeader
      eyebrow="工作区首页"
      title="工作台"
      description="从最近上下文继续，或开启一项新的智能任务。"
      :icon="LayoutDashboard"
    />

    <section class="hero-card overflow-hidden rounded-panel border border-violet-200/70 bg-gradient-to-br from-violet-600 via-violet-600 to-indigo-700 p-6 text-white shadow-panel sm:p-8">
      <div class="relative z-10 max-w-2xl">
        <p class="text-sm font-medium text-violet-100">{{ todayText }}</p>
        <h2 class="mt-3 text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">
          {{ greeting }}，{{ displayName }}
        </h2>
        <p class="mt-3 max-w-xl text-sm leading-6 text-violet-100">
          把想法交给 AI，把知识、Agent 与工作流组织成可持续推进的任务。
        </p>
        <div class="mt-6 flex flex-wrap gap-3">
          <AppButton variant="primary" :icon="MessageSquare" class="!bg-white !text-violet-700 hover:!bg-violet-50" @click="router.push('/chat')">
            新建对话
          </AppButton>
          <AppButton :icon="BookOpen" class="!border-white/30 !bg-white/10 !text-white hover:!bg-white/20" @click="router.push('/knowledge/base')">
            浏览知识库
          </AppButton>
        </div>
      </div>
    </section>

    <StatStrip>
      <MetricCard v-for="stat in stats" :key="stat.label" v-bind="stat" />
    </StatStrip>

    <div v-if="errorMessage" role="alert" class="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
      <span>{{ errorMessage }}</span>
      <AppButton size="sm" @click="loadDashboard">重新加载</AppButton>
    </div>

    <div class="grid gap-8 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
      <ContentSection title="继续任务" description="回到最近更新的对话、知识库、Agent 或工作流。">
        <AppLoading v-if="loading" />
        <AppEmpty v-else-if="recentWork.length === 0" description="暂无最近任务，先从新建对话开始。">
          <AppButton size="sm" :icon="MessageSquare" @click="router.push('/chat')">新建对话</AppButton>
        </AppEmpty>
        <div v-else class="grid gap-3 sm:grid-cols-2">
          <ResourceCard
            v-for="item in recentWork"
            :key="`${item.path}-${item.id}`"
            :title="item.title || '未命名任务'"
            :description="formatRelative(item.updatedAt)"
            :icon="Clock3"
          >
            <template #actions>
              <AppButton size="sm" :icon="ArrowRight" @click="router.push(resolveDashboardTarget({ type: item.type, resourceId: item.id }))">继续</AppButton>
            </template>
          </ResourceCard>
        </div>
      </ContentSection>

      <ContentSection title="快捷动作" description="选择一种工作方式，立即开始。">
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
          <button
            v-for="action in quickActions"
            :key="action.path"
            class="group flex w-full items-start gap-4 rounded-panel border border-line bg-surface-raised p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-panel"
            @click="router.push(action.path)"
          >
            <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300">
              <component :is="action.icon" class="h-5 w-5" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2 text-sm font-semibold text-ink">
                {{ action.title }}
                <AppTag v-if="action.admin" variant="info">管理员</AppTag>
              </span>
              <span class="mt-1 block text-xs leading-5 text-ink-muted">{{ action.description }}</span>
            </span>
            <ArrowRight class="mt-1 h-4 w-4 text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-violet-600" />
          </button>
        </div>
      </ContentSection>
    </div>

    <ContentSection title="最近活动" description="按最近更新时间汇总你的工作区变化。">
      <AppLoading v-if="loading" />
      <AppEmpty v-else-if="activityViews.length === 0" description="暂无活动记录。" />
      <AppCard v-else :padded="false">
        <button
          v-for="item in activityViews"
          :key="`${item.type}-${item.title}-${item.occurredAt}`"
          class="flex w-full items-center gap-4 border-b border-line px-5 py-4 text-left last:border-b-0 hover:bg-accent/50"
          @click="router.push(resolveDashboardTarget({ type: item.type, resourceId: item.resourceId }))"
        >
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-control" :class="activityToneClass(item.tone)">
            <component :is="item.icon" class="h-4 w-4" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-ink">{{ item.title || '未命名活动' }}</span>
            <span class="mt-0.5 block text-xs text-ink-muted">{{ item.kindLabel }} · {{ item.timeLabel }}</span>
          </span>
          <ArrowRight class="h-4 w-4 shrink-0 text-ink-muted" />
        </button>
      </AppCard>
    </ContentSection>

    <ContentSection title="服务与用量" :description="authStore.isAdmin ? '展示真实依赖探测与全系统资源用量。' : '展示个人资源用量。'">
      <div class="grid gap-4" :class="authStore.isAdmin ? 'lg:grid-cols-2' : ''">
        <AppCard v-if="authStore.isAdmin" title="服务状态">
          <AppLoading v-if="loading" />
          <AppEmpty v-else-if="serviceHealth.length === 0" description="暂未获取服务状态。" />
          <div v-else class="space-y-3">
            <div v-for="service in serviceViews" :key="service.key" class="flex items-center justify-between gap-4 text-sm">
              <span>
                <span class="block text-ink-muted">{{ service.label }}</span>
                <span class="mt-0.5 block text-xs text-ink-muted">{{ service.reportLabel }}</span>
              </span>
              <AppTag :variant="service.displayStatus === 'UP' ? 'success' : 'danger'">{{ service.statusLabel }}</AppTag>
            </div>
          </div>
        </AppCard>
        <AppCard title="资源用量">
          <div class="grid grid-cols-2 gap-4">
            <div v-for="usage in usageItems" :key="usage.label" class="rounded-control border border-line bg-surface p-4">
              <p class="text-xs text-ink-muted">{{ usage.label }}</p>
              <p class="mt-2 text-xl font-semibold text-ink">{{ usage.value }}</p>
            </div>
          </div>
        </AppCard>
      </div>
    </ContentSection>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, type Component } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, BookOpen, Bot, Clock3, LayoutDashboard, MessageSquare, Zap } from 'lucide-vue-next'
import {
  getDashboardStats,
  getDashboardSystemStats,
  getDashboardWorkspace,
  type DashboardActivity,
  type DashboardRecentItem,
  type DashboardStats
} from '@/api/dashboard'
import { getServiceHealth, type ServiceHealth } from '@/api/monitor'
import {
  AppButton,
  AppCard,
  AppEmpty,
  AppLoading,
  AppTag,
  ContentSection,
  MetricCard,
  PageHeader,
  PageShell,
  ResourceCard,
  StatStrip
} from '@/components/ui'
import { useAuthStore } from '@/stores/auth'
import { buildQuickActions, mapDashboardActivity, mapDashboardService, resolveDashboardTarget, type ActivityTone } from './dashboard'

const router = useRouter()
const authStore = useAuthStore()
const loading = ref(true)
const errorMessage = ref('')
const dashboardStats = ref<DashboardStats | null>(null)
type RecentWorkView = DashboardRecentItem & { type: string }
const recentWork = ref<RecentWorkView[]>([])
const activities = ref<DashboardActivity[]>([])
const serviceHealth = ref<ServiceHealth[]>([])
const agentCount = ref<number | null>(null)

const todayText = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
const greeting = new Date().getHours() < 12 ? '早上好' : new Date().getHours() < 18 ? '下午好' : '晚上好'
const displayName = computed(() => authStore.userInfo?.nickname || authStore.userInfo?.username || '欢迎回来')
const quickActions = computed(() => buildQuickActions(authStore.isAdmin))
const activityViews = computed(() => activities.value.map(mapDashboardActivity))
const serviceViews = computed(() => serviceHealth.value.map(mapDashboardService))

const fmtTokens = (value: number) => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : value >= 1_000 ? `${(value / 1_000).toFixed(1)}k` : String(value)
const knownValue = (value?: number | null) => value == null ? '—' : value
const stats = computed<{ label: string; value: string | number; hint: string; icon: Component }[]>(() => [
  { label: '今日对话', value: knownValue(dashboardStats.value?.todaySessions), hint: '当天创建的会话', icon: MessageSquare },
  { label: '知识库', value: knownValue(dashboardStats.value?.kbCount), hint: authStore.isAdmin ? '全系统知识库' : '个人可用知识库', icon: BookOpen },
  { label: '今日 Token', value: dashboardStats.value ? fmtTokens(dashboardStats.value.todayTokens) : '—', hint: '当天已采集用量', icon: Zap },
  { label: 'Agent', value: knownValue(agentCount.value), hint: '可运行的智能体', icon: Bot }
])
const usageItems = computed(() => [
  { label: '累计 Token', value: dashboardStats.value ? fmtTokens(dashboardStats.value.tokenTotal) : '—' },
  { label: '文档', value: knownValue(dashboardStats.value?.docCount) },
  { label: '文件', value: knownValue(dashboardStats.value?.fileCount) },
  { label: '今日 Token', value: dashboardStats.value ? fmtTokens(dashboardStats.value.todayTokens) : '—' }
])

function formatRelative(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '更新时间未知' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function activityToneClass(tone: ActivityTone): string {
  if (tone === 'primary') return 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300'
  return 'bg-accent text-ink-muted'
}

async function loadDashboard() {
  loading.value = true
  errorMessage.value = ''
  dashboardStats.value = null
  recentWork.value = []
  activities.value = []
  serviceHealth.value = []
  agentCount.value = null
  const statsRequest = authStore.isAdmin ? getDashboardSystemStats : getDashboardStats
  const [statsResult, workspaceResult, healthResult] = await Promise.allSettled([
    statsRequest(),
    getDashboardWorkspace(),
    authStore.isAdmin ? getServiceHealth() : Promise.resolve([] as ServiceHealth[])
  ])

  if (statsResult.status === 'fulfilled') dashboardStats.value = statsResult.value
  if (workspaceResult.status === 'fulfilled') {
    const workspace = workspaceResult.value
    agentCount.value = workspace.kpis.find((item) => item.key === 'agents')?.value ?? null
    recentWork.value = Object.entries(workspace.recent)
      .flatMap(([type, items]) => items.map((item) => ({ ...item, type })))
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(0, 6)
    activities.value = workspace.activities ?? []
  }
  if (healthResult.status === 'fulfilled') serviceHealth.value = healthResult.value

  const healthFailed = authStore.isAdmin && healthResult.status === 'rejected'
  if (statsResult.status === 'rejected' || workspaceResult.status === 'rejected' || healthFailed) {
    errorMessage.value = statsResult.status === 'rejected' && workspaceResult.status === 'rejected'
      ? '工作台数据加载失败，请稍后重试。'
      : '部分工作台数据暂时不可用，已保留成功加载的内容。'
    console.error('[dashboard] failed to load', {
      stats: statsResult.status === 'rejected' ? statsResult.reason : undefined,
      workspace: workspaceResult.status === 'rejected' ? workspaceResult.reason : undefined,
      health: healthResult.status === 'rejected' ? healthResult.reason : undefined
    })
  }
  loading.value = false
}

onMounted(loadDashboard)
</script>
