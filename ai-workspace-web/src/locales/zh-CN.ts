export const zhCN = {
  actions: {
    create: '新建', edit: '编辑', delete: '删除', save: '保存', cancel: '取消',
    confirm: '确认', retry: '重试', search: '搜索',
  },
  feedback: {
    loading: '加载中', empty: '暂无数据', failed: '操作失败', success: '操作成功',
  },
  status: {
    PENDING: '等待中', PROCESSING: '处理中', RUNNING: '运行中', SUCCESS: '成功',
    DONE: '已完成', FAILED: '失败', CANCELLED: '已取消',
  },
} as const

export function localizeStatus(value: string): string {
  return zhCN.status[value as keyof typeof zhCN.status] ?? value
}
