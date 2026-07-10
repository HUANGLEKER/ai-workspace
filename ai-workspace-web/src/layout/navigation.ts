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
}

export interface NavGroup {
  label: string
  admin?: boolean
  items: NavItem[]
}

export const navGroups: NavGroup[] = [
  {
    label: 'Chat',
    items: [
      { path: '/dashboard', title: '仪表盘', icon: LayoutDashboard },
      { path: '/chat', title: 'AI 对话', icon: MessageSquare }
    ]
  },
  {
    label: 'Knowledge',
    items: [
      { path: '/knowledge/base', title: '知识库', icon: BookOpen },
      { path: '/knowledge/rag', title: '知识库问答', icon: FileSearch }
    ]
  },
  {
    label: 'Memory',
    items: [{ path: '/memory', title: '记忆中心', icon: Brain }]
  },
  {
    label: 'Agent',
    items: [
      { path: '/prompt', title: '提示词中心', icon: Sparkles },
      { path: '/agent', title: 'Agent', icon: Cpu }
    ]
  },
  {
    label: 'Workflow',
    items: [
      { path: '/workflow', title: '工作流', icon: Workflow }
    ]
  },
  {
    label: 'Plugin',
    items: [
      { path: '/file', title: '文件中心', icon: Folder },
      { path: '/tool', title: '工具中心', icon: Wrench },
      { path: '/plugin', title: '插件平台', icon: Puzzle },
      { path: '/webhook', title: 'Webhook', icon: Radio },
      { path: '/mcp', title: 'MCP 服务', icon: Plug }
    ]
  },
  {
    label: 'Observability',
    items: [
      { path: '/observability', title: '调用观测', icon: BarChart3 }
    ]
  },
  {
    label: 'Evaluation',
    items: [
      { path: '/evaluation/dataset', title: '评测数据集', icon: BookOpen },
      { path: '/evaluation/experiment', title: '评测实验', icon: Activity }
    ]
  },
  {
    label: 'System',
    admin: true,
    items: [
      { path: '/monitor', title: '系统监控', icon: Activity },
      { path: '/system/user', title: '用户管理', icon: Users },
      { path: '/system/model', title: '模型管理', icon: Boxes },
      { path: '/system/job', title: '定时任务', icon: Timer }
    ]
  }
]

export const getVisibleNavGroups = (isAdmin: boolean) =>
  navGroups.filter((group) => !group.admin || isAdmin)

export const isNavItemActive = (currentPath: string, itemPath: string) =>
  currentPath === itemPath || currentPath.startsWith(itemPath + '/')

export const productIcon = Bot
