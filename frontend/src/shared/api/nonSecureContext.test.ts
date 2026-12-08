import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { askAgent } from './chat'
import { useAuthStore } from '../stores/auth'
import type { AuthUser } from '../types/cases'

function sseResponse(frames: string[]) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      for (const frame of frames) controller.enqueue(encoder.encode(frame))
      controller.close()
    },
  })
  return { ok: true, headers: new Headers({ 'content-type': 'text/event-stream' }), body }
}

// 非安全上下文（http:// 外部地址映射访问）里浏览器不提供 crypto.randomUUID，
// 对话发送不应因此失败。
describe('askAgent without crypto.randomUUID', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useAuthStore().user = { id: 'user-1', username: '老师预览', role: 'user' } satisfies AuthUser
    vi.stubGlobal('crypto', {})
    vi.stubGlobal('window', {
      setTimeout: (handler: () => void, ms?: number) => setTimeout(handler, ms),
      clearTimeout: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('still sends the stream request and returns the reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      sseResponse(['data: {"type":"delta","delta":"你好"}\n\n', 'data: {"type":"done"}\n\n']),
    )
    vi.stubGlobal('fetch', fetchMock)

    const output = await askAgent({
      mode: '对话交流',
      question: '你好',
      sessionId: 'session-1',
      conversationId: 'conversation-1',
      userMessageId: 'message-1',
      assistantMessageId: 'message-2',
      onUpdate: () => {},
    })

    expect(output).toBe('你好')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/chat/stream')
    expect(JSON.parse(String(init.body)).request_id).toBeTruthy()
  })
})
