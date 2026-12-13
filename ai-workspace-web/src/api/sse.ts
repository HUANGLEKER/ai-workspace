import { sessionCurrent, sessionToken, userEpoch, userSignal } from '@/stores/userScope'
import { expireSession, refreshSession } from './authSession'
/**
 * 共享 SSE 流式工具
 *
 * Axios 不支持流式读取响应体，所有 SSE 端点改用原生 fetch()。
 * 本模块统一处理各调用方共有的传输层关注点：鉴权头注入、
 * 增量 UTF-8 解码、行缓冲、data: 解析、[DONE] 哨兵识别
 * 以及 AbortController 取消支持。
 * 各 API 模块只需提供 URL、请求体以及如何将载荷映射为展示文本。
 */

import { localizeRequestError } from '@/locales/zh-CN'

export interface StreamSSEOptions {
  requireDone?: boolean
  onCancel?: () => void
  isActive?: () => boolean
  /** 每收到一个解码后的文本片段时触发 */
  onChunk: (text: string) => void
  /** 流结束时恰好触发一次：[DONE] 哨兵、自然关闭或用户中止均会调用 */
  onDone: () => void
  /** 非中止类传输错误或 HTTP 错误时触发 */
  onError: (err: string) => void
  /** 可选的取消信号，例如"停止生成"按钮绑定的 AbortController.signal */
  signal?: AbortSignal
  /**
   * 将原始 data: 载荷映射为展示文本。
   * 返回字符串则通过 onChunk 输出，返回 undefined 则忽略该帧（如元数据帧）。
   *
   * 默认从 JSON 载荷中依次取 content / text / delta 字段，均不存在时回退为原始字符串。
   * RAG 流式场景可传入自定义提取器，例如：
   * `(d) => { const j = JSON.parse(d); return j.type === 'token' ? j.token : undefined }`
   */
  extract?: (data: string) => string | undefined
  /**
   * 非展示文本帧（extract 返回 undefined 的帧，如 token 统计、元数据）的旁路回调。
   * 用于 SSE 中夹带的结构化信息（例如 {"type":"usage",...}），与正文 token 解耦，
   * 不进入 onChunk，因此不会阻塞/污染 Markdown 渲染。
   */
  onMeta?: (data: string) => void
}

const defaultExtract = (data: string): string | undefined => {
  try {
    const parsed = JSON.parse(data)
    // token 是 FastAPI chat 流的载荷字段（{"session_id","token"}）
    return parsed.token ?? parsed.content ?? parsed.text ?? parsed.delta ?? undefined
  } catch {
    return data || undefined
  }
}

export interface SSEEvent {
  id: string
  event: string
  data: string
}
export interface StreamEventSSEOptions {
  lastEventId?: number
  signal?: AbortSignal
  onEvent: (event: SSEEvent) => void
  onDone: () => void
  onError: (message: string) => void
}

/** Shared UTF-8/line framing. GET events need a blank delimiter; token streams retain their final-line behavior. */
async function* decodedSSELines(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal?: AbortSignal,
  flushFinalLine = false,
) {
  const decoder = new TextDecoder()
  let buffer = ''
  while (!signal?.aborted) {
    const { done, value } = await reader.read()
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    while (buffer.length > 0) {
      const index = buffer.search(/[\r\n]/)
      if (index < 0) break
      if (!done && buffer[index] === '\r' && index === buffer.length - 1) break
      const size = buffer[index] === '\r' && buffer[index + 1] === '\n' ? 2 : 1
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + size)
      yield line
      if (signal?.aborted) return
    }
    if (done) {
      if (flushFinalLine && buffer) yield buffer
      return
    }
  }
}

/** Consume complete GET SSE events; incomplete frames are replayed after reconnect. */
export async function streamEventSSE(
  url: string,
  opts: StreamEventSSEOptions,
  retried = false,
): Promise<void> {
  const epoch = userEpoch()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const token = sessionToken()
    if (token === null) return
    const signal = opts.signal ? AbortSignal.any([opts.signal, userSignal()]) : userSignal()
    const response = await fetch(url, {
      method: 'GET',
      signal,
      headers: {
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts.lastEventId != null ? { 'Last-Event-ID': String(opts.lastEventId) } : {}),
      },
    })
    if (!sessionCurrent(epoch)) return
    if (response.status === 401) {
      if (!retried && (await refreshSession()) && epoch === userEpoch())
        return streamEventSSE(url, opts, true)
      if (epoch === userEpoch()) await expireSession()
      return
    }
    const contentType = response.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      const result = await response.json()
      if (result.code === 401) {
        if (!retried && (await refreshSession()) && epoch === userEpoch())
          return streamEventSSE(url, opts, true)
        if (epoch === userEpoch()) await expireSession()
        return
      }
      throw new Error(result.message || `请求失败：${result.code ?? response.status}`)
    }
    if (!response.ok) throw new Error(`请求失败：${response.status}`)
    if (!contentType.includes('text/event-stream') || !response.body)
      throw new Error('请求失败：响应格式异常')
    reader = response.body.getReader()
    let id = ''
    let event = ''
    let data: string[] = []
    const line = (value: string) => {
      if (value === '') {
        if (data.length && epoch === userEpoch())
          opts.onEvent({ id, event: event || 'message', data: data.join('\n') })
        event = ''
        data = []
        return
      }
      if (value.startsWith(':')) return
      const colon = value.indexOf(':')
      const field = colon < 0 ? value : value.slice(0, colon)
      let payload = colon < 0 ? '' : value.slice(colon + 1)
      if (payload.startsWith(' ')) payload = payload.slice(1)
      if (field === 'data') data.push(payload)
      else if (field === 'event') event = payload
      else if (field === 'id' && !payload.includes('\0')) id = payload
    }
    for await (const value of decodedSSELines(reader, signal)) line(value)
    if (epoch === userEpoch()) opts.onDone()
  } catch (error) {
    if (epoch !== userEpoch()) return
    if (opts.signal?.aborted || (error as Error).name === 'AbortError') opts.onDone()
    else opts.onError(localizeRequestError((error as Error).message || '连接失败'))
  } finally {
    if (reader) {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
}

/**
 * 以 JSON 格式 POST body 到 url，并以 SSE 方式消费响应流。
 * 流结束时 Promise resolve；不会 reject，错误通过 onError 回调传递。
 */
export async function streamSSE(
  url: string,
  body: unknown,
  opts: StreamSSEOptions,
  retried = false,
): Promise<void> {
  const epoch = userEpoch()
  const { extract = defaultExtract } = opts
  const signal = opts.signal ? AbortSignal.any([opts.signal, userSignal()]) : userSignal()
  const active = () => epoch === userEpoch() && (opts.isActive?.() ?? true)
  const onChunk = (text: string) => {
    if (active()) opts.onChunk(text)
  }
  const onDone = () => {
    if (active()) opts.onDone()
  }
  const onError = (error: string) => {
    if (active()) opts.onError(error)
  }
  const onMeta = (data: string) => {
    if (active()) opts.onMeta?.(data)
  }
  const token = sessionToken()
  if (token === null) return
  let finished = false
  let failed = false
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  const finish = () => {
    if (!finished && !failed) {
      finished = true
      onDone()
    }
  }
  const fail = (message: string) => {
    if (finished || failed) return
    failed = true
    onError(message)
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    })

    if (!sessionCurrent(epoch)) return
    if (response.status === 401) {
      if (!retried && (await refreshSession()) && epoch === userEpoch())
        return streamSSE(url, body, opts, true)
      if (epoch === userEpoch()) {
        fail('登录已过期')
        await expireSession()
      }
      return
    }
    if (!response.ok) {
      fail(`请求失败：${response.status}`)
      return
    }

    // 后端约定错误（如限流 429）以 HTTP 200 + JSON 包装返回，并非 SSE 流。
    // 不在此拦截的话这类响应没有任何 data: 行，会被静默当作空流结束。
    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.includes('application/json')) {
      try {
        const result = await response.json()
        if (result.code === 401) {
          if (!retried && (await refreshSession()) && epoch === userEpoch())
            return streamSSE(url, body, opts, true)
          if (epoch === userEpoch()) {
            fail('登录已过期')
            await expireSession()
          }
          return
        }
        fail(result.message || `请求失败：${result.code ?? '未知错误'}`)
      } catch {
        fail('请求失败：响应格式异常')
      }
      return
    }

    reader = response.body!.getReader()

    // 返回 true 表示收到 [DONE] 哨兵，外层循环应停止读取
    const handleLine = (line: string): boolean => {
      if (!line.startsWith('data:')) return false
      // SSE 规范允许 "data:" 后跟一个可选空格，兼容两种格式
      const raw = line.slice(5)
      const data = raw.startsWith(' ') ? raw.slice(1) : raw
      if (data === '[DONE]') return true
      try {
        const parsed = JSON.parse(data)
        if (typeof parsed?.error === 'string' && parsed.error.trim()) {
          fail(parsed.error)
          return true
        }
      } catch {
        // 非 JSON 帧交由 extract / onMeta 继续处理
      }
      const text = extract(data)
      if (text) onChunk(text)
      else onMeta?.(data)
      return false
    }

    for await (const line of decodedSSELines(reader, signal, true)) {
      if (handleLine(line)) {
        finish()
        return
      }
    }
    if (signal.aborted && opts.onCancel) {
      if (active()) opts.onCancel()
    } else if (opts.requireDone) fail('连接中断，未收到结束标志')
    else finish()
  } catch (e) {
    // 用户主动中止不视为错误，正常完结已接收到的内容
    if ((e as Error).name === 'AbortError' && (signal.aborted || !opts.requireDone)) {
      if (opts.onCancel) {
        if (active()) opts.onCancel()
      } else finish()
      return
    }
    fail(localizeRequestError((e as Error).message || '连接失败'))
  } finally {
    if (reader) {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
}
