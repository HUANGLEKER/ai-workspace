export type FileListTicket = { generation: number }

export function createFileWorkspaceState() {
  let generation = 0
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
  }

  return { issueListRequest, acceptListRequest, dispose }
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

type WindowOpener = (url?: string | URL, target?: string, features?: string) => Window | null

export function openSignedDownload(url: string, open: WindowOpener): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  try {
    return open(url, '_blank', 'noopener,noreferrer') !== null
  } catch {
    return false
  }
}
