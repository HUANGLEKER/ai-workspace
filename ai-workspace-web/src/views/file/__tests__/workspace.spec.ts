import { describe, expect, it, vi } from 'vitest'
import {
  closeDownloadTarget,
  convergeFilePage,
  createFileWorkspaceState,
  navigateSignedDownload,
  openDownloadTarget,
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

  it('opens a safe placeholder synchronously and navigates only to http signed URLs', () => {
    const target = { opener: window, closed: false, close: vi.fn(), location: { replace: vi.fn() } }
    const open = vi.fn(() => target)
    expect(openDownloadTarget(open)).toBe(target)
    expect(open).toHaveBeenCalledWith('about:blank', '_blank')
    expect(target.opener).toBeNull()
    expect(navigateSignedDownload(target, '')).toBe(false)
    expect(navigateSignedDownload(target, 'javascript:alert(1)')).toBe(false)
    expect(target.location.replace).not.toHaveBeenCalled()
    expect(navigateSignedDownload(target, 'https://files.example.test/signed')).toBe(true)
    expect(target.location.replace).toHaveBeenCalledWith('https://files.example.test/signed')
  })

  it('handles blocked, inaccessible and closable download targets without throwing', () => {
    expect(openDownloadTarget(vi.fn(() => null))).toBeNull()
    const inaccessible = {
      closed: false,
      close: vi.fn(),
      get location(): { replace: (url: string) => void } { throw new Error('cross origin') }
    }
    expect(navigateSignedDownload(inaccessible, 'https://files.example.test/signed')).toBe(false)
    expect(() => closeDownloadTarget(inaccessible)).not.toThrow()
    expect(inaccessible.close).toHaveBeenCalled()
  })

  it('closes and rejects a placeholder when severing opener access fails', () => {
    const target = {
      closed: false,
      close: vi.fn(),
      location: { replace: vi.fn() },
      set opener(_value: unknown) { throw new Error('denied') }
    }
    expect(openDownloadTarget(vi.fn(() => target))).toBeNull()
    expect(target.close).toHaveBeenCalled()
    expect(target.location.replace).not.toHaveBeenCalled()
  })

  it('invalidates lifecycle tickets after disposal', () => {
    const workspace = createFileWorkspaceState()
    const download = workspace.issueLifecycleTicket()
    expect(workspace.isActive(download)).toBe(true)
    workspace.dispose()
    expect(workspace.isActive(download)).toBe(false)
    expect(workspace.isDisposed()).toBe(true)
  })
})
