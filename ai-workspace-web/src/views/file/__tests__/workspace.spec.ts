import { describe, expect, it, vi } from 'vitest'
import {
  convergeFilePage,
  createFileWorkspaceState,
  openSignedDownload,
  settleFileMutation
} from '../workspace'

describe('file workspace', () => {
  it('accepts only the latest list request and rejects work after disposal', () => {
    const workspace = createFileWorkspaceState()
    const first = workspace.issueListRequest()
    const latest = workspace.issueListRequest()
    expect(workspace.acceptListRequest(first)).toBe(false)
    expect(workspace.acceptListRequest(latest)).toBe(true)
    workspace.dispose()
    expect(workspace.acceptListRequest(latest)).toBe(false)
  })

  it('converges pagination after deleting the last record', () => {
    expect(convergeFilePage(3, 10, 20)).toBe(2)
    expect(convergeFilePage(1, 10, 0)).toBe(1)
    expect(convergeFilePage(4, 10, 21)).toBe(3)
  })

  it('does not report a failed mutation as successful', async () => {
    await expect(settleFileMutation(async () => { throw new Error('offline') })).resolves.toBe(false)
    await expect(settleFileMutation(async () => undefined)).resolves.toBe(true)
  })

  it('rejects missing or unsafe signed URLs without invoking the browser', () => {
    const open = vi.fn()
    expect(openSignedDownload('', open)).toBe(false)
    expect(openSignedDownload('javascript:alert(1)', open)).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('reports popup blocking and accepts only http signed URLs', () => {
    expect(openSignedDownload('https://files.example.test/signed', vi.fn(() => null))).toBe(false)
    const open = vi.fn(() => ({ closed: false } as Window))
    expect(openSignedDownload('http://minio.test/signed', open)).toBe(true)
    expect(open).toHaveBeenCalledWith('http://minio.test/signed', '_blank', 'noopener,noreferrer')
  })
})
