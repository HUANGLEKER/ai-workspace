<template>
  <PageShell>
    <PageHeader title="系统监控" description="管理员专用的依赖健康与机器资源视图">
      <template #actions>
        <span v-if="lastUpdated" class="text-xs text-ink-muted">更新于 {{ lastUpdated }}</span>
        <AppButton :icon="RefreshCw" :loading="monitor.loading.value" @click="refresh">刷新</AppButton>
        <AppButton :variant="autoRefresh ? 'primary' : 'secondary'" @click="toggleAuto">{{ autoRefresh ? '关闭自动刷新' : '自动刷新 5s' }}</AppButton>
      </template>
    </PageHeader>
    <AppTabs :tabs="tabs" model-value="monitor" @change="navigate" />

    <ContentSection title="依赖服务" description="健康检查独立于机器指标，局部失败不会清空另一部分。">
      <div v-if="monitor.healthError.value" role="alert" class="rounded-control border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
        {{ monitor.healthError.value }} <AppButton size="sm" variant="ghost" @click="monitor.refreshHealth(getServiceHealth)">重试健康检查</AppButton>
      </div>
      <div v-else class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article v-for="svc in health" :key="svc.name" class="rounded-panel border border-line bg-surface p-4">
          <div class="flex items-center justify-between gap-2"><strong class="text-sm text-ink">{{ svc.name }}</strong><AppTag :variant="svc.status === 'UP' ? 'success' : 'danger'">{{ localizeStatus(svc.status) }}</AppTag></div>
          <p class="mt-2 break-all text-xs text-ink-muted">{{ svc.status === 'UP' ? `${svc.latency} ms` : svc.message }} · {{ svc.target }}</p>
        </article>
      </div>
    </ContentSection>

    <ContentSection title="机器资源" description="CPU、内存、进程堆与磁盘使用率。">
      <div v-if="monitor.machineError.value" role="alert" class="rounded-control border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
        {{ monitor.machineError.value }} <AppButton size="sm" variant="ghost" @click="monitor.refreshMachine(getServerInfo)">重试机器指标</AppButton>
      </div>
      <template v-else-if="server">
        <StatStrip>
          <AppCard title="CPU"><UsageBar :percent="pct(server.cpu.usedPercent)"/><p class="mt-2 text-xs text-ink-muted">{{ fmtPct(server.cpu.usedPercent) }} · {{ server.cpu.cores }} 核</p></AppCard>
          <AppCard title="物理内存"><UsageBar :percent="pct(server.memory.usedPercent)"/><p class="mt-2 text-xs text-ink-muted">{{ fmtBytes(server.memory.used) }} / {{ fmtBytes(server.memory.total) }}</p></AppCard>
          <AppCard title="进程堆"><UsageBar :percent="pct(server.runtime.usedPercent)"/><p class="mt-2 text-xs text-ink-muted">{{ fmtBytes(server.runtime.heapAlloc) }} / {{ fmtBytes(server.runtime.heapSys) }}</p></AppCard>
        </StatStrip>
        <div class="mt-4 overflow-x-auto rounded-panel border border-line p-4">
          <div v-for="disk in server.disks" :key="disk.path" class="mb-4 min-w-[32rem] last:mb-0"><div class="mb-2 flex justify-between text-sm"><span>{{ disk.path }}</span><span class="text-ink-muted">{{ fmtBytes(disk.used) }} / {{ fmtBytes(disk.total) }}</span></div><UsageBar :percent="pct(disk.usedPercent)"/></div>
        </div>
      </template>
    </ContentSection>
  </PageShell>
</template>

<script setup lang="ts">
import { localizeStatus } from '@/locales/zh-CN'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { RefreshCw } from 'lucide-vue-next'
import { getServerInfo, getServiceHealth, type ServerInfo, type ServiceHealth } from '@/api/monitor'
import { AppButton, AppCard, AppTabs, AppTag, ContentSection, PageHeader, PageShell, StatStrip } from '@/components/ui'
import { createMonitorRefresh } from '@/views/observability/workspace'
import UsageBar from './UsageBar.vue'

const router = useRouter()
const tabs = [{ label: '概览', name: 'overview' }, { label: '调用', name: 'calls' }, { label: '成本', name: 'cost' }, { label: '审计', name: 'audit' }, { label: '监控', name: 'monitor' }]
const monitor = createMonitorRefresh<ServerInfo, ServiceHealth[]>()
const server = computed(() => monitor.machine.value)
const health = computed(() => monitor.health.value ?? [])
const lastUpdated = ref('')
const autoRefresh = ref(false)
let timer: ReturnType<typeof setInterval> | null = null
const refresh = async () => { if (await monitor.refresh(getServerInfo, getServiceHealth)) lastUpdated.value = new Date().toLocaleTimeString('zh-CN') }
const toggleAuto = () => { autoRefresh.value = !autoRefresh.value; if (timer) clearInterval(timer); timer = autoRefresh.value ? setInterval(refresh, 5000) : null }
const navigate = (tab: string | number) => { if (tab !== 'monitor') router.push({ path: '/observability', query: { tab: String(tab) } }) }
onMounted(refresh)
onUnmounted(() => { if (timer) clearInterval(timer); monitor.invalidate() })
const pct = (v: number) => v < 0 ? 0 : Math.round(v)
const fmtPct = (v: number) => v < 0 ? 'N/A' : `${v.toFixed(1)}%`
const fmtBytes = (bytes: number) => { if (!bytes) return '0 B'; const u = ['B','KB','MB','GB','TB']; const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), u.length - 1); return `${(bytes / 1024 ** i).toFixed(1)} ${u[i]}` }
</script>
