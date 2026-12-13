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
    FAILED: '失败',
    CANCELLED: '已取消',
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
    CANCELED: '已取消',
    SKIPPED: '已跳过',
    completed: '已完成',
    success: '成功',
    failed: '失败',
    running: '运行中',
  },
} as const

export function localizeStatus(value: string): string {
  return zhCN.status[value as keyof typeof zhCN.status] ?? value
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
