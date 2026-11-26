import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { askAgent } from './chat'
import { archiveChatMessages, saveChatSnapshot, saveChatSnapshotOnExit } from './chatHistory'
import { setLocalUser } from './localAuth'
import { useAuthStore } from '../stores/auth'
import type { AuthUser } from '../types/cases'
import type { ChatConversation } from '../types/chat'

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

function memoryLocalStorage() {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size
    },
  }
}

function conversationFixture(): ChatConversation {
  const now = new Date().toISOString()
  return {
    id: 'conversation-1',
    sessionId: 'session-1',
    title: '社区养老服务',
    mode: '对话交流',
    pinned: false,
    createdAt: now,
    updatedAt: now,
    messages: [
      { id: 'message-1', role: 'user', content: '你好', createdAt: now, status: 'done' },
      { id: 'message-2', role: 'assistant', content: '你好！', createdAt: now, status: 'done' },
    ],
  }
}

// 非安全上下文（http:// 外部地址映射访问）里浏览器不提供 crypto.randomUUID，
// 对话发送与聊天记录持久化不应因此失败。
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

describe('chat history persistence without crypto.randomUUID', () => {
  let storage: ReturnType<typeof memoryLocalStorage>

  beforeEach(() => {
    setLocalUser({ id: 'user-1', username: '老师预览', role: 'user' } satisfies AuthUser)
    vi.stubGlobal('crypto', {})
    storage = memoryLocalStorage()
    vi.stubGlobal('window', { localStorage: storage })
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('navigator', { sendBeacon: vi.fn() })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    setLocalUser(null)
  })

  it('archiveChatMessages queues a durable record with a fallback id', () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    const conversation = conversationFixture()
    expect(() =>
      archiveChatMessages(conversation, [conversation.messages[0]!]),
    ).not.toThrow()

    const records = JSON.parse(
      storage.getItem('yxt_pending_chat_records:user-1') || '{}',
    ) as Record<string, { id: string }>
    expect(records['message-1']?.id).toBeTruthy()
  })

  it('saveChatSnapshot uploads the snapshot', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{}',
      json: async () => ({}),
    })
    vi.stubGlobal('fetch', fetchMock)

    const conversation = conversationFixture()
    await expect(
      saveChatSnapshot({ activeConversationId: conversation.id, conversations: [conversation] }),
    ).resolves.toBeUndefined()

    expect(fetchMock.mock.calls.some(([url]) => url === '/api/local-auth/chat/snapshot')).toBe(true)
  })

  it('saveChatSnapshotOnExit sends beacons', () => {
    const sendBeacon = vi.fn()
    vi.stubGlobal('navigator', { sendBeacon })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    const conversation = conversationFixture()
    expect(() =>
      saveChatSnapshotOnExit({
        activeConversationId: conversation.id,
        conversations: [conversation],
      }),
    ).not.toThrow()

    const urls = sendBeacon.mock.calls.map(([url]) => url)
    expect(urls).toContain('/api/local-auth/chat/archive')
    expect(urls).toContain('/api/local-auth/chat/snapshot')
  })
})
