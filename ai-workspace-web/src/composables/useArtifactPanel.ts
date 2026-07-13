/**
 * Feature 2：Artifact 面板状态。
 *
 * 维护「当前在右侧面板展示的 Artifact 集合 + 选中项 + 开合/全屏」状态，并提供
 * 与流式渲染对齐的实时更新：sync() 用最新文本重算 Artifact，按 id 原地合并，
 * 既能在流式期间持续刷新预览，又不丢失用户已选中的标签页。
 */
import { ref, computed } from 'vue'
import { extractArtifacts, type Artifact } from '@/utils/artifacts'

export function useArtifactPanel() {
  const open = ref(false)
  const fullscreen = ref(false)
  const artifacts = ref<Artifact[]>([])
  const activeId = ref('')
  /**
   * 版本链（P3-4）：同会话内同 id 的 Artifact 每轮完成后归档为一个历史版本，
   * 面板可回切查看。键为 Artifact id，值为按时间升序的历史快照（不含当前在流的实时版本）。
   */
  const versions = ref<Record<string, Artifact[]>>({})

  const active = computed<Artifact | null>(
    () => artifacts.value.find((a) => a.id === activeId.value) || artifacts.value[0] || null
  )

  /** 显式打开（点击消息上的「在面板打开」入口） */
  function show(list: Artifact[], focusId?: string) {
    if (!list.length) return
    artifacts.value = list
    activeId.value = focusId || (artifacts.value.some((a) => a.id === activeId.value) ? activeId.value : list[0].id)
    open.value = true
  }

  /**
   * 流式期间实时同步：从最新正文重算 Artifact 并原地合并。
   * 检测到 Artifact 只更新摘要数据；Inspector 必须由用户显式打开，避免打断阅读。
   */
  function sync(content: string) {
    const next = extractArtifacts(content)
    if (!next.length) return
    // 按 id 合并：保留引用稳定，仅更新内容，避免预览整块重挂载
    const merged = next.map((n) => {
      const prev = artifacts.value.find((a) => a.id === n.id)
      return prev ? Object.assign(prev, n) : n
    })
    artifacts.value = merged
    if (!activeId.value || !merged.some((a) => a.id === activeId.value)) {
      activeId.value = merged[0].id
    }
  }

  /** 把当前 Artifact 集合归档为历史版本（内容相对上一版本有变化才记，避免空版本） */
  function commitVersions() {
    for (const a of artifacts.value) {
      const list = versions.value[a.id] || (versions.value[a.id] = [])
      const last = list[list.length - 1]
      if (!last || last.content !== a.content) {
        list.push({ ...a }) // 快照：与实时引用解耦
      }
    }
  }

  /** 新一轮回复开始：先把上一轮成品归档为版本。 */
  function newTurn() {
    commitVersions()
  }

  /** 切换会话时清空版本链，避免跨会话串味 */
  function clearVersions() {
    versions.value = {}
  }

  function close() {
    open.value = false
    fullscreen.value = false
  }

  function reset() {
    close()
    artifacts.value = []
    activeId.value = ''
    versions.value = {}
  }

  function select(id: string) {
    activeId.value = id
  }

  return { open, fullscreen, artifacts, activeId, active, versions, show, sync, newTurn, clearVersions, close, reset, select }
}
