export function teamMembers(raw: unknown, available: string[]) {
  const config = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!config || !Array.isArray(config.agents)) throw new Error('团队配置无效')
  const originals = new Map<string, unknown>()
  for (const member of config.agents) {
    const id = typeof member === 'number' ? member : member?.id
    if (!Number.isSafeInteger(id) || id <= 0 || !available.includes(String(id)) || originals.has(String(id))) {
      throw new Error('团队成员缺失、重复或无效')
    }
    originals.set(String(id), member)
  }
  return {
    ids: [...originals.keys()],
    maxSteps: String(config.max_steps ?? 20),
    save(ids: string[], steps: string) {
      if (!ids.length || ids.some(id => !available.includes(id))) throw new Error('请选择有效的团队成员')
      const agents = ids.map(id => originals.get(id) ?? Number(id))
      return { ...config, agents, max_steps: Number(steps) || 20 }
    }
  }
}
