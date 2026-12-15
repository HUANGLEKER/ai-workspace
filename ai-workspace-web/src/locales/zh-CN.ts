export const zhCN = {
  actions: {
    create: '新建',
    edit: '编辑',
    delete: '删除',
    save: '保存',
    cancel: '取消',
    confirm: '确认',
    retry: '重试',
    search: '搜索',
  },
  feedback: {
    loading: '加载中',
    empty: '暂无数据',
    failed: '操作失败',
    success: '操作成功',
  },
  status: {
    PENDING: '等待中',
    PROCESSING: '处理中',
    RUNNING: '运行中',
    SUCCESS: '成功',
    DONE: '已完成',
    COMPLETED: '已完成',
    FAILED: '失败',
    ERROR: '异常',
    CANCELLED: '已取消',
    CANCELED: '已取消',
    DISPATCHING: '调度中',
    WAITING: '等待唤醒',
    APPROVAL_REQUIRED: '等待审批',
    SUCCEEDED: '成功',
    UNKNOWN: '结果待核实',
    APPROVED: '已批准',
    REJECTED: '已拒绝',
    INVALIDATED: '已失效',
    UP: '正常',
    DOWN: '异常',
    DEGRADED: '降级',
    SKIPPED: '已跳过',
    ENABLED: '已启用',
    DISABLED: '已停用',
    ACTIVE: '活跃',
    INACTIVE: '未启用',
    PAUSED: '已暂停',
    TIMEOUT: '已超时',
    QUEUED: '排队中',
    DELETING: '删除中',
    completed: '已完成',
    success: '成功',
    failed: '失败',
    running: '运行中',
    pending: '等待中',
    processing: '处理中',
    done: '已完成',
    enabled: '已启用',
    disabled: '已停用',
    up: '正常',
    down: '异常',
    unknown: '结果待核实',
  },
} as const

export function localizeStatus(value: string): string {
  if (!value) return '未知'
  const direct = zhCN.status[value as keyof typeof zhCN.status]
  if (direct) return direct
  const upper = value.toUpperCase()
  const byUpper = zhCN.status[upper as keyof typeof zhCN.status]
  return byUpper ?? value
}

export function localizeRequestError(message: string): string {
  if (
    [
      'Network Error',
      'Failed to fetch',
      'Load failed',
      'NetworkError when attempting to fetch resource.',
    ].includes(message)
  )
    return '网络连接失败，请检查网络后重试'
  if (/^timeout of \d+ms exceeded$/.test(message)) return '请求超时，请稍后重试'
  return message
}
