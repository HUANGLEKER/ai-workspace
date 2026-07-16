import type { Component } from 'vue'
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  Boxes,
  Cpu,
  Brain,
  FileSearch,
  Folder,
  LayoutDashboard,
  MessageSquare,
  Plug,
  Puzzle,
  Sparkles,
  Timer,
  Users,
  Workflow,
  Wrench,
  Radio
} from 'lucide-vue-next'

export interface NavItem {
  path: string
  title: string
  icon: Component
  admin?: boolean
}

export type DomainId =
  | 'home'
  | 'chat'
  | 'knowledge'
  | 'memory'
  | 'agent'
  | 'workflow'
  | 'evaluation'
  | 'extensions'
  | 'observability'
  | 'system'

export interface NavDomain {
  id: DomainId
  label: string
  admin?: boolean
  items: NavItem[]
}

export const navDomains: NavDomain[] = [
  {
    id: 'home',
    label: 'Home',
    items: [{ path: '/dashboard', title: '仪表盘', icon: LayoutDashboard }]
  },
  {
    id: 'chat',
    label: 'Chat',
    items: [{ path: '/chat', title: 'AI 对话', icon: MessageSquare }]
  },
  {
    id: 'knowledge',
    label: 'Knowledge',
    items: [
      { path: '/knowledge/base', title: '知识库', icon: BookOpen },
      { path: '/knowledge/document', title: '文档管理', icon: FileSearch },
      { path: '/knowledge/rag', title: '知识库问答', icon: FileSearch }
    ]
  },
  {
    id: 'memory',
    label: 'Memory',
    items: [{ path: '/memory', title: '记忆中心', icon: Brain }]
  },
  {
    id: 'agent',
    label: 'Agent',
    items: [
      { path: '/prompt', title: '提示词中心', icon: Sparkles },
      { path: '/agent', title: 'Agent', icon: Cpu }
    ]
  },
  {
    id: 'workflow',
    label: 'Workflow',
    items: [
      { path: '/workflow', title: '工作流', icon: Workflow }
    ]
  },
  {
    id: 'evaluation',
    label: 'Evaluation',
    items: [
      { path: '/evaluation/dataset', title: '评测数据集', icon: BookOpen },
      { path: '/evaluation/experiment', title: '评测实验', icon: Activity }
    ]
  },
  {
    id: 'extensions',
    label: 'Extensions',
    items: [
      { path: '/file', title: '文件中心', icon: Folder },
      { path: '/tool', title: '工具中心', icon: Wrench },
      { path: '/plugin', title: '插件平台', icon: Puzzle },
      { path: '/webhook', title: 'Webhook', icon: Radio },
      { path: '/mcp', title: 'MCP 服务', icon: Plug }
    ]
  },
  {
    id: 'observability',
    label: 'Observability',
    items: [
      { path: '/observability', title: '调用观测', icon: BarChart3 },
      { path: '/monitor', title: '系统监控', icon: Activity, admin: true }
    ]
  },
  {
    id: 'system',
    label: 'System',
    admin: true,
    items: [
      { path: '/system/user', title: '用户管理', icon: Users },
      { path: '/system/model', title: '模型管理', icon: Boxes },
      { path: '/system/job', title: '定时任务', icon: Timer }
    ]
  }
]

export const getVisibleDomains = (isAdmin: boolean): NavDomain[] =>
  navDomains
    .filter((domain) => !domain.admin || isAdmin)
    .map((domain) => ({
      ...domain,
      items: domain.items.filter((item) => !item.admin || isAdmin)
    }))

export const getActiveDomain = (currentPath: string, isAdmin = false) =>
  getVisibleDomains(isAdmin).find((domain) =>
    domain.items.some((item) => isNavItemActive(currentPath, item.path))
  )

/** @deprecated Use navDomains. */
export const navGroups = navDomains

/** @deprecated Use getVisibleDomains. */
export const getVisibleNavGroups = getVisibleDomains

export const isNavItemActive = (currentPath: string, itemPath: string) =>
  currentPath === itemPath || currentPath.startsWith(itemPath + '/')

export const productIcon = Bot
