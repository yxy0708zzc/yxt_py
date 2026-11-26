// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createChatTtsWebSocket, requestChatTts } from './chatTts'

type Control = Record<string, unknown> & { type: string }

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  readonly sent: string[] = []
  readonly url: string
  readyState = 0
  bufferedAmount = 0
  binaryType = ''
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: (() => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  close = vi.fn(() => { this.readyState = 2 })

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  send(value: string) { this.sent.push(value) }
  open() { this.readyState = 1; this.onopen?.() }
  message(data: unknown) { this.onmessage?.({ data } as MessageEvent) }
  controls(): Control[] { return this.sent.map((value) => JSON.parse(value) as Control) }
}

function latestSocket() {
  const socket = FakeWebSocket.instances.at(-1)
  if (!socket) throw new Error('Expected a WebSocket')
  return socket
}

beforeEach(() => {
  FakeWebSocket.instances = []
  vi.stubGlobal('WebSocket', FakeWebSocket)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('requestChatTts', () => {
  it('returns validated audio blob', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]), { headers: { 'content-type': 'audio/mpeg' } })))
    const blob = await requestChatTts({ text: '你好' })
    expect(blob.type).toBe('audio/mpeg')
  })

  it('rejects non-audio responses without leaking body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'bad' }), { status: 502, headers: { 'content-type': 'application/json' } })))
    await expect(requestChatTts({ text: '你好' })).rejects.toThrow('bad')
  })
})

describe('createChatTtsWebSocket', () => {
  it('uses the same-origin endpoint, sends start on open, and resolves only on ready', async () => {
    const stream = createChatTtsWebSocket({ text: '第一句', voiceId: 'vivi' })
    let ready = false
    const starting = stream.start().then(() => { ready = true })
    const socket = latestSocket()
    const url = new URL(socket.url)

    expect(url.origin.replace(/^http/, 'ws')).toBe(window.location.origin.replace(/^http/, 'ws'))
    expect(url.pathname).toBe('/api/v1/chat/tts/stream')
    expect(url.search).toBe('')
    expect(socket.sent).toEqual([])

    socket.open()
    expect(socket.controls()[0]).toMatchObject({ type: 'start', voice_id: 'vivi', format: 'mp3' })
    expect(socket.controls()[0].stream_id).toEqual(expect.any(String))
    await Promise.resolve()
    expect(ready).toBe(false)

    socket.message(JSON.stringify({ type: 'ready', stream_id: socket.controls()[0].stream_id, window: 2 }))
    await starting
    expect(ready).toBe(true)
    expect(socket.controls()[1]).toEqual({ type: 'text', stream_id: socket.controls()[0].stream_id, sequence: 0, text: '第一句' })
    stream.cancel()
  })

  it('queues text before ready and sends contiguous sequences in order', async () => {
    const stream = createChatTtsWebSocket({ text: '甲' })
    const starting = stream.start()
    const socket = latestSocket()
    stream.sendText('乙')
    stream.sendText('丙')
    socket.open()
    expect(socket.controls().filter((message) => message.type === 'text')).toEqual([])

    const streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 3 }))
    await starting
    expect(socket.controls().filter((message) => message.type === 'text')).toEqual([
      { type: 'text', stream_id: streamId, sequence: 0, text: '甲' },
      { type: 'text', stream_id: streamId, sequence: 1, text: '乙' },
      { type: 'text', stream_id: streamId, sequence: 2, text: '丙' },
    ])
    stream.cancel()
  })

  it('bounds the unacknowledged window, resumes on ACK, and never treats finish as an ACK', async () => {
    const stream = createChatTtsWebSocket({ text: '甲' })
    const starting = stream.start()
    const socket = latestSocket()
    stream.sendText('乙')
    stream.sendText('丙')
    socket.open()
    const streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 1 }))
    await starting
    stream.finish()

    expect(socket.controls().filter((message) => message.type === 'text').map((message) => message.text)).toEqual(['甲'])
    expect(socket.controls().some((message) => message.type === 'finish')).toBe(false)

    socket.message(JSON.stringify({ type: 'ack', stream_id: streamId, sequence: 0 }))
    expect(socket.controls().filter((message) => message.type === 'text').map((message) => message.text)).toEqual(['甲', '乙'])
    expect(socket.controls().some((message) => message.type === 'finish')).toBe(false)

    socket.message(JSON.stringify({ type: 'ack', stream_id: streamId, sequence: 1 }))
    expect(socket.controls().filter((message) => message.type === 'text').map((message) => message.text)).toEqual(['甲', '乙', '丙'])
    expect(socket.controls().some((message) => message.type === 'finish')).toBe(false)

    socket.message(JSON.stringify({ type: 'ack', stream_id: streamId, sequence: 2 }))
    expect(socket.controls().at(-1)).toEqual({ type: 'finish', stream_id: streamId, sequence: 3 })
    stream.finish()
    expect(socket.controls().filter((message) => message.type === 'finish')).toHaveLength(1)
    stream.cancel()
  })

  it('respects socket bufferedAmount and resumes queued text after it drains', async () => {
    vi.useFakeTimers()
    const stream = createChatTtsWebSocket({ text: '甲', maxBufferedAmount: 32 })
    const starting = stream.start()
    const socket = latestSocket()
    socket.bufferedAmount = 100
    socket.open()
    const streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 2 }))
    await starting
    expect(socket.controls().filter((message) => message.type === 'text')).toEqual([])

    socket.bufferedAmount = 0
    await vi.advanceTimersByTimeAsync(50)
    expect(socket.controls().filter((message) => message.type === 'text')).toHaveLength(1)
    stream.cancel()
  })

  it('forwards binary chunks immediately and preserves Blob/ArrayBuffer ordering', async () => {
    const chunks: ArrayBuffer[] = []
    const stream = createChatTtsWebSocket({ onAudioChunk: (chunk) => chunks.push(chunk) })
    const starting = stream.start()
    const socket = latestSocket()
    socket.open()
    const streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 2 }))
    await starting

    socket.message(new Uint8Array([1, 2]).buffer)
    expect(chunks.map((chunk) => [...new Uint8Array(chunk)])).toEqual([[1, 2]])
    const blob = new Blob([new Uint8Array([3, 4])])
    Object.defineProperty(blob, 'arrayBuffer', { value: () => Promise.resolve(new Uint8Array([3, 4]).buffer) })
    socket.message(blob)
    socket.message(new Uint8Array([5, 6]).buffer)
    await vi.waitFor(() => expect(chunks).toHaveLength(3))
    expect(chunks.map((chunk) => [...new Uint8Array(chunk)])).toEqual([[1, 2], [3, 4], [5, 6]])
    stream.cancel()
  })

  it('delays done until pending Blob audio is emitted before onComplete', async () => {
    const chunks: ArrayBuffer[] = []
    const onComplete = vi.fn()
    const stream = createChatTtsWebSocket({ onAudioChunk: (chunk) => chunks.push(chunk), onComplete })
    const starting = stream.start()
    const socket = latestSocket()
    socket.open()
    const streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 2 }))
    await starting
    stream.finish()

    const blob = new Blob([new Uint8Array([3, 4])])
    Object.defineProperty(blob, 'arrayBuffer', { value: () => Promise.resolve(new Uint8Array([3, 4]).buffer) })
    socket.message(blob)
    socket.message(JSON.stringify({ type: 'done', stream_id: streamId }))
    expect(onComplete).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(chunks).toHaveLength(1))
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce())
    expect(chunks.map((chunk) => [...new Uint8Array(chunk)])).toEqual([[3, 4]])
  })

  it('cancels explicitly and ignores all stale events from the old socket', async () => {
    const onAudioChunk = vi.fn()
    const onComplete = vi.fn()
    const onError = vi.fn()
    const stream = createChatTtsWebSocket({ onAudioChunk, onComplete, onError })
    const starting = stream.start()
    const socket = latestSocket()
    socket.open()
    const streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 2 }))
    await starting
    const oldMessage = socket.onmessage
    const oldClose = socket.onclose

    stream.cancel()
    expect(socket.controls().at(-1)).toEqual({ type: 'cancel', stream_id: streamId })
    expect(socket.close).toHaveBeenCalledOnce()
    oldMessage?.({ data: new Uint8Array([1]).buffer } as MessageEvent)
    oldMessage?.({ data: JSON.stringify({ type: 'done', stream_id: streamId }) } as MessageEvent)
    oldMessage?.({ data: JSON.stringify({ type: 'error', message: 'late' }) } as MessageEvent)
    oldClose?.({ code: 1006 } as CloseEvent)
    expect(onAudioChunk).not.toHaveBeenCalled()
    expect(onComplete).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('reports safe server errors and rejects readiness only once', async () => {
    const onError = vi.fn()
    const stream = createChatTtsWebSocket({ onError })
    const starting = stream.start()
    const socket = latestSocket()
    socket.open()
    socket.message(JSON.stringify({ type: 'error', code: 'TTS_FAILED', message: '暂时不可用' }))

    await expect(starting).rejects.toThrow('暂时不可用')
    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error)
    socket.onclose?.({ code: 1006 } as CloseEvent)
    expect(onError).toHaveBeenCalledOnce()
  })

  it('treats an unexpected close after ready as a failure and done as completion', async () => {
    const firstError = vi.fn()
    const first = createChatTtsWebSocket({ onError: firstError })
    const firstStart = first.start()
    let socket = latestSocket()
    socket.open()
    let streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 2 }))
    await firstStart
    socket.onclose?.({ code: 1000 } as CloseEvent)
    expect(firstError).toHaveBeenCalledOnce()

    const onComplete = vi.fn()
    const secondError = vi.fn()
    const second = createChatTtsWebSocket({ onComplete, onError: secondError })
    const secondStart = second.start()
    socket = latestSocket()
    socket.open()
    streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 2 }))
    await secondStart
    second.finish()
    socket.message(JSON.stringify({ type: 'done', stream_id: streamId }))
    socket.message(JSON.stringify({ type: 'done', stream_id: streamId }))
    socket.onclose?.({ code: 1000 } as CloseEvent)
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce())
    expect(secondError).not.toHaveBeenCalled()
  })

  it('aborts with a normal close rather than passing the abort Event as a close code', async () => {
    const controller = new AbortController()
    const stream = createChatTtsWebSocket({ signal: controller.signal })
    const starting = stream.start()
    const socket = latestSocket()
    socket.open()
    const streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 2 }))
    await starting

    controller.abort()
    expect(socket.controls().at(-1)).toEqual({ type: 'cancel', stream_id: streamId })
    expect(socket.close).toHaveBeenCalledWith(1000, '')
  })

  it('rejects an oversized initial text against maxPendingTextChars', () => {
    expect(() => createChatTtsWebSocket({ text: 'x'.repeat(5), maxPendingTextChars: 4 })).toThrow('排队文本过多')
  })

  it('bounds queued text and lets recovery retrieve unsent text in order', async () => {
    const stream = createChatTtsWebSocket({ text: '甲', maxPendingTexts: 3 })
    const starting = stream.start()
    const socket = latestSocket()
    stream.sendText('乙')
    stream.sendText('丙')
    expect(() => stream.sendText('丁')).toThrow('排队文本过多')
    socket.open()
    const streamId = socket.controls()[0].stream_id
    socket.message(JSON.stringify({ type: 'ready', stream_id: streamId, window: 1 }))
    await starting

    expect(stream.takePendingText()).toEqual(['乙', '丙'])
    expect(stream.takePendingText()).toEqual([])
    stream.cancel()
  })
})
