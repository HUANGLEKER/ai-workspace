import type { Component } from 'vue'
import {
  Bot,
  BookOpen,
  GitBranch,
  MessageSquare,
  MonitorCog,
  type LucideIcon
} from 'lucide-vue-next'

import type { DashboardActivity } from '@/api/dashboard'

export interface DashboardQuickAction {
  path: string
  title: string
  description: string
  icon: Component
  admin?: boolean
}

export type ActivityTone = 'neutral' | 'primary' | 'danger'

export interface DashboardActivityView extends DashboardActivity {
  kindLabel: string
  timeLabel: string
  statusLabel?: string
  tone: ActivityTone
  icon: LucideIcon
}

type ActivityInput = DashboardActivity & { status?: string }

const primaryActions: DashboardQuickAction[] = [
  { path: '/chat', title: '开始对话', description: '与模型协作，快速推进当前任务。', icon: MessageSquare },
  { path: '/knowledge/base', title: '管理知识', description: '整理资料并构建可检索的知识库。', icon: BookOpen },
  { path: '/agent', title: '运行 Agent', description: '配置并运行面向目标的智能体。', icon: Bot },
  { path: '/workflow', title: '编排流程', description: '将多步骤任务组织成可复用工作流。', icon: GitBranch }
]

const adminActions: DashboardQuickAction[] = [
  { path: '/monitor', title: '系统监控', description: '查看服务健康状态与运行指标。', icon: MonitorCog, admin: true }
]

export function buildQuickActions(isAdmin: boolean): DashboardQuickAction[] {
  return isAdmin ? [...primaryActions, ...adminActions] : [...primaryActions]
}

const activityKinds: Record<string, Pick<DashboardActivityView, 'kindLabel' | 'icon' | 'tone'>> = {
  chats: { kindLabel: '对话', icon: MessageSquare, tone: 'primary' },
  knowledgeBases: { kindLabel: '知识库', icon: BookOpen, tone: 'primary' },
  agents: { kindLabel: 'Agent', icon: Bot, tone: 'primary' },
  workflows: { kindLabel: '工作流', icon: GitBranch, tone: 'primary' }
}

function formatActivityTime(value?: string): string {
  if (!value) return '时间未知'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '时间未知'
  return date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export function mapDashboardActivity(activity: ActivityInput): DashboardActivityView {
  const kind = activityKinds[activity.type] ?? {
    kindLabel: '工作区活动',
    icon: MonitorCog,
    tone: 'neutral' as const
  }
  const failed = activity.status?.toUpperCase() === 'FAILED'

  return {
    ...activity,
    ...kind,
    timeLabel: formatActivityTime(activity.occurredAt),
    statusLabel: failed ? '执行失败' : undefined,
    tone: failed ? 'danger' : kind.tone
  }
}
