const MAX_AVATAR_SIZE = 5 * 1024 * 1024

export function validateAvatarFile(file: File): string | null {
  if (!file.type.startsWith('image/')) return '请选择图片文件'
  if (file.size > MAX_AVATAR_SIZE) return '头像不能超过 5MB'
  return null
}

export function parseAvatarUpload(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const data = (body as { data?: unknown }).data
  if (!data || typeof data !== 'object') return null
  const value = (data as { url?: unknown }).url
  if (typeof value !== 'string') return null
  const url = value.trim()
  if (!url || url.startsWith('//')) return null
  if (url.startsWith('/')) return url
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol)) return null
    if (parsed.username || parsed.password) return null
    return url
  } catch {
    return null
  }
}
