export function edgeBranch(edge: any): string {
  const values = [edge.branch, edge.condition, edge.case, edge.data?.branch, edge.data?.condition, edge.data?.case, edge.sourceHandle, edge.label]
  return String(values.find(v => v != null && String(v).trim()) ?? '')
}

export function branchError(definition: string) {
  if (!definition.trim()) return
  let graph
  try { graph = JSON.parse(definition) } catch { return '工作流格式无效' }
  if (!Array.isArray(graph?.nodes) || !Array.isArray(graph.edges ?? [])) return '工作流格式无效'
  for (const node of graph.nodes) {
    const kind = node?.type || node?.data?.kind
    if (!['switch', 'condition'].includes(kind)) continue
    const routes = new Set<string>()
    for (const edge of graph.edges ?? []) {
      if (edge?.source !== node.id) continue
      let key = edgeBranch(edge).trim().toLowerCase()
      if (['else', '*'].includes(key)) key = 'default'
      if (kind === 'condition') {
        if (['1', 'yes'].includes(key)) key = 'true'
        if (['0', 'no'].includes(key)) key = 'false'
        if (!['true', 'false', 'default'].includes(key)) return '条件分支请填写 true、false 或 default'
      }
      if (!key || routes.has(key) || !graph.nodes.some((n: any) => n?.id === edge.target)) {
        return '请检查分支值是否为空、重复或缺少目标节点'
      }
      routes.add(key)
    }
    if (!routes.size) return '请为分支节点添加出边'
  }
}
