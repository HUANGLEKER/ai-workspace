export type FileListTicket = { generation: number }
export type FileLifecycleTicket = { generation: number }

export type DownloadTarget = {
  opener?: unknown | null
  closed?: boolean
  close: () => void
  location: { replace: (url: string) => void }
}

type DownloadOpener = (url?: string | URL, target?: string, features?: string) => DownloadTarget | null

export function createFileWorkspaceState() {
  let generation = 0
  let lifecycleGeneration = 0
  let disposed = false

  function issueListRequest(): FileListTicket {
    generation += 1
    return { generation }
  }

  function acceptListRequest(ticket: FileListTicket) {
    return !disposed && ticket.generation === generation
  }

  function dispose() {
    disposed = true
    generation += 1
    lifecycleGeneration += 1
  }

  function issueLifecycleTicket(): FileLifecycleTicket {
    return { generation: lifecycleGeneration }
  }

  function isActive(ticket: FileLifecycleTicket) {
    return !disposed && ticket.generation === lifecycleGeneration
  }

  function isDisposed() { return disposed }

  return { issueListRequest, acceptListRequest, issueLifecycleTicket, isActive, isDisposed, dispose }
}

export function convergeFilePage(currentPage: number, pageSize: number, total: number) {
  return Math.min(Math.max(1, currentPage), Math.max(1, Math.ceil(total / pageSize)))
}

export async function settleFileMutation(action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action()
    return true
  } catch {
    return false
  }
}

export function openDownloadTarget(open: DownloadOpener): DownloadTarget | null {
  let target: DownloadTarget | null = null
  try {
    target = open('about:blank', '_blank')
    if (!target) return null
    target.opener = null
    return target
  } catch {
    closeDownloadTarget(target)
    return null
  }
}

export function navigateSignedDownload(target: DownloadTarget, url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  try {
    if (target.closed) return false
    target.location.replace(url)
    return true
  } catch {
    return false
  }
}

export function closeDownloadTarget(target: DownloadTarget | null) {
  if (!target) return
  try { if (!target.closed) target.close() } catch { /* inaccessible WindowProxy */ }
}
