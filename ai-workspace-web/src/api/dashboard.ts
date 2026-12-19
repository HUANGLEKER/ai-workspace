/**
 * 仪表盘统计 API
 *
 * 返回当前登录用户维度的统计数据（非全局），由后端按 userId 隔离查询。
 */
import request from './request'

/** 仪表盘统计卡片数据，全部按当前用户范围统计 */
export interface DashboardStats {
  /** 今日发起的对话会话数 */
  todaySessions: number
  /** 当前用户创建的知识库数量 */
  kbCount: number
  /** 当前用户上传的文档总数 */
  docCount: number
  /** 当前用户上传的文件总数 */
  fileCount: number
  /** 累计 token 消耗（usage_daily 聚合 + 今日实时） */
  tokenTotal: number
  tokenTotalIncomplete: boolean
  /** 今日 token 消耗（实时） */
  todayTokens: number
  todayTokensIncomplete: boolean
}

export const getDashboardStats = () => request.get<unknown, DashboardStats>('/dashboard/stats')

export const getDashboardSystemStats = () =>
  request.get<unknown, DashboardStats>('/dashboard/system-stats')

export interface DashboardKPI {
  key: string
  label: string
  value: number
  incomplete?: boolean
}
export interface DashboardRecentItem {
  id: number
  title: string
  updatedAt: string
  path: string
}
export interface DashboardActivity {
  resourceId: number
  type: string
  title: string
  occurredAt: string
  path: string
}
export interface DashboardSystemStatus {
  key: string
  label: string
  status: 'UP' | 'DOWN' | 'UNKNOWN'
}
export interface DashboardWorkspace {
  kpis: DashboardKPI[]
  recent: Record<string, DashboardRecentItem[]>
  activities: DashboardActivity[]
  systemStatus: DashboardSystemStatus[]
}

export const getDashboardWorkspace = () =>
  request.get<unknown, DashboardWorkspace>('/dashboard/workspace')
