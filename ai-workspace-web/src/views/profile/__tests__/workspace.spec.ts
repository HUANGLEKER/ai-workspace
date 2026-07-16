import { describe, expect, it } from 'vitest'
import { parseAvatarUpload, validateAvatarFile } from '../workspace'

describe('profile workspace', () => {
  it('accepts only image MIME files no larger than 5MB', () => {
    expect(validateAvatarFile(new File(['x'], 'x.txt', { type: 'text/plain' }))).toBe('请选择图片文件')
    expect(validateAvatarFile(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'x.png', { type: 'image/png' }))).toBe('头像不能超过 5MB')
    expect(validateAvatarFile(new File(['x'], 'x.png', { type: 'image/png' }))).toBeNull()
  })

  it('accepts only a non-empty wrapped avatar URL', () => {
    expect(parseAvatarUpload({ data: { url: ' https://cdn.test/avatar.png ' } })).toBe('https://cdn.test/avatar.png')
    expect(parseAvatarUpload({ data: { url: 'http://localhost:8080/avatar.png' } })).toBe('http://localhost:8080/avatar.png')
    expect(parseAvatarUpload({ data: { url: '/api/files/avatar.png' } })).toBe('/api/files/avatar.png')
    expect(parseAvatarUpload({ data: {} })).toBeNull()
    expect(parseAvatarUpload({ url: 'https://wrong-shape.test' })).toBeNull()
    for (const url of ['javascript:alert(1)', 'data:image/png;base64,abc', 'file:///tmp/a.png', '//evil.test/a.png', 'https://user:pass@cdn.test/a.png']) {
      expect(parseAvatarUpload({ data: { url } })).toBeNull()
    }
  })
})
