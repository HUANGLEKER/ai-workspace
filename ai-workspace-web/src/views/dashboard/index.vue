<template>
  <PageShell gap="lg">
      <PageHeader
        title="工作台"
        :icon="LayoutDashboard"
        :description="`欢迎回来，${todayText}`"
      >
      <template #actions>
        <AppButton variant="primary" :icon="MessageSquare" @click="router.push('/chat')">新建对话</AppButton>
      </template>
      </PageHeader>

    <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <MetricCard
        v-for="stat in stats"
        :key="stat.label"
        :label="stat.label"
        :value="stat.value"
        :hint="stat.hint"
        :icon="stat.icon"
      />
    </div>

    <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <AppCard title="继续工作">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <ResourceCard
            v-for="action in recentWork"
            :key="action.id"
            :title="action.title"
            :description="formatRelative(action.updatedAt)"
            :icon="Clock3"
          >
            <template #actions>
              <AppButton size="sm" :icon="ArrowRight" @click="router.push(action.path)">继续</AppButton>
            </template>
          </ResourceCard>
        </div>
      </AppCard>

      <div class="flex flex-col gap-4">
        <AppCard title="最近活动">
          <div class="space-y-3">
            <button
              v-for="item in activities"
              :key="item.title"
            class="flex w-full items-start gap-3 rounded-control p-3 text-left transition-all duration-200 ease-out hover:bg-accent"
              @click="router.push(item.path)"
            >
              <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-accent text-accent-fg">
                <Clock3 class="h-4 w-4" />
              </div>
              <div class="min-w-0">
                <div class="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">{{ item.title }}</div>
                <p class="mt-0.5 line-clamp-2 text-xs leading-5 text-zinc-500 dark:text-zinc-400">{{ formatRelative(item.occurredAt) }}</p>
              </div>
            </button>
          </div>
        </AppCard>

        <AppCard title="系统状态">
          <div class="space-y-3 text-sm">
            <div v-for="service in systemStatus" :key="service.key" class="flex items-center justify-between">
              <span class="text-ink-muted">{{ service.label }}</span>
              <span :class="service.status === 'UP' ? 'text-success' : 'text-ink-muted'" class="text-xs font-medium">{{ service.status === 'UP' ? '在线' : '未知' }}</span>
            </div>
          </div>
        </AppCard>
      </div>
    </div>
  </PageShell>
</template>

<script setup lang="ts">
import { onMounted, ref, type Component } from 'vue'
import { useRouter } from 'vue-router'
import {
  ArrowRight,
  BookOpen,
  Cpu,
  Clock3,
  LayoutDashboard,
  MessageSquare,
  Zap
} from 'lucide-vue-next'
import { getDashboardStats, getDashboardWorkspace, type DashboardActivity, type DashboardRecentItem, type DashboardSystemStatus } from '@/api/dashboard'
import { AppButton, AppCard, MetricCard, PageHeader, PageShell, ResourceCard } from '@/components/ui'

const router = useRouter()
const recentWork = ref<DashboardRecentItem[]>([])
const activities = ref<DashboardActivity[]>([])
const systemStatus = ref<DashboardSystemStatus[]>([])

const todayText = new Date().toLocaleDateString('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'long'
})

const formatRelative = (value: string) => new Date(value).toLocaleString('zh-CN', { hour: '2-digit', minute: '2-digit' })

const stats = ref<{ label: string; value: number | string; hint: string; icon: Component }[]>([
  { label: '今日对话', value: 0, hint: '当天创建的会话', icon: MessageSquare },
  { label: '知识库', value: 0, hint: '个人可用知识库', icon: BookOpen },
  { label: '今日 Token', value: 0, hint: '当天消耗估算', icon: Zap },
  { label: 'Agent', value: 0, hint: '可运行的智能体', icon: Cpu }
])

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k'
  return String(n)
}

onMounted(async () => {
  try {
    const data = await getDashboardStats()
    stats.value[0].value = data.todaySessions
    stats.value[1].value = data.kbCount
    stats.value[2].value = fmtTokens(data.todayTokens ?? 0)
    const workspace = await getDashboardWorkspace()
    stats.value[3].value = workspace.kpis.find((item) => item.key === 'agents')?.value ?? 0
    recentWork.value = Object.values(workspace.recent).flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6)
    activities.value = workspace.activities
    systemStatus.value = workspace.systemStatus
  } catch (err) {
    console.error('[dashboard] failed to load stats', err)
  }
})

</script>
