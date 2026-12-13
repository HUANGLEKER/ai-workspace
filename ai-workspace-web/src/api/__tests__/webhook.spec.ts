import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addWebhookEndpoint,
  deleteWebhookEndpoint,
  getWebhookEvents,
  listWebhookEndpoints,
} from '../webhook'

const requestMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../request', () => ({
  default: requestMock,
}))

describe('Webhook API', () => {
  beforeEach(() => vi.clearAllMocks())

  it('封装 Sprint 16B webhook endpoint 和 event 接口路径', () => {
    listWebhookEndpoints()
    addWebhookEndpoint({
      name: 'GitHub Push',
      path: 'github-push',
      eventType: 'github.push',
      secret: 's',
      targetType: 'workflow',
      targetId: 7,
    })
    getWebhookEvents({ page: 2, size: 20 })
    deleteWebhookEndpoint(9)

    expect(requestMock.get).toHaveBeenNthCalledWith(1, '/webhook/endpoint/list')
    expect(requestMock.post).toHaveBeenNthCalledWith(
      1,
      '/webhook/endpoint/add',
      {
        name: 'GitHub Push',
        path: 'github-push',
        eventType: 'github.push',
        secret: 's',
        targetType: 'workflow',
        targetId: 7,
      },
      { silent: true },
    )
    expect(requestMock.get).toHaveBeenNthCalledWith(2, '/webhook/event/page', {
      params: { page: 2, size: 20 },
    })
    expect(requestMock.delete).toHaveBeenNthCalledWith(1, '/webhook/endpoint/9', { silent: true })
  })
})
