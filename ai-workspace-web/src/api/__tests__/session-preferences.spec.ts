import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateSessionPreferences } from '../chat'
import { updateRagSessionPreferences } from '../kb'

const requestMock = vi.hoisted(() => ({ put: vi.fn() }))
vi.mock('../request', () => ({ default: requestMock }))

describe('session preferences API', () => {
  beforeEach(() => vi.clearAllMocks())

  it('updates Chat and RAG preference endpoints', () => {
    updateSessionPreferences(7, { pinned: true, favorite: false })
    updateRagSessionPreferences(9, { pinned: false, favorite: true })

    expect(requestMock.put).toHaveBeenNthCalledWith(1, '/chat/session/7/preferences', {
      pinned: true,
      favorite: false,
    })
    expect(requestMock.put).toHaveBeenNthCalledWith(2, '/rag/session/9/preferences', {
      pinned: false,
      favorite: true,
    })
  })
})
