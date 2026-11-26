import { appPath } from '../utils/appPath'

export interface ChatTtsOptions {
  text: string
  voiceId?: string
  format?: 'mp3' | 'wav'
  signal?: AbortSignal
}

export async function requestChatTts(options: ChatTtsOptions): Promise<Blob> {
  const response = await fetch('/api/v1/chat/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(options),
    signal: options.signal,
  })
  if (!response.ok) {
    let message = '云端语音播报失败。'
    try {
      const payload = await response.json()
      if (typeof payload.message === 'string') message = payload.message
    } catch {}
    throw new Error(message)
  }
  const type = response.headers.get('content-type')?.split(';')[0] || ''
  if (!type.startsWith('audio/')) throw new Error('云端语音返回格式无效。')
  return response.blob()
}

export interface ChatTtsStreamOptions {
  text?: string
  voiceId?: string
  signal?: AbortSignal
  maxPendingTexts?: number
  maxPendingTextChars?: number
  maxBufferedAmount?: number
  onAudioChunk?: (chunk: ArrayBuffer) => void
  onReady?: () => void
  onComplete?: () => void
  onError?: (error: Error) => void
}

export interface ChatTtsWebSocketClient {
  readonly socket: WebSocket | null
  start(): Promise<void>
  sendText(text: string): void
  finish(): void
  cancel(): void
  close(code?: number, reason?: string): void
  /** Removes and returns text that has not yet been written to the socket. */
  takePendingText(): string[]
}

type StreamPhase = 'idle' | 'connecting' | 'ready' | 'done' | 'failed' | 'cancelled'

function streamUrl(): string {
  const base = typeof window === 'undefined' ? 'http://localhost' : window.location.href
  const url = new URL(appPath('/api/v1/chat/tts/stream'), base)
  if (url.protocol === 'http:') url.protocol = 'ws:'
  if (url.protocol === 'https:') url.protocol = 'wss:'
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new Error('云端语音连接地址无效。')
  url.username = ''
  url.password = ''
  url.search = ''
  url.hash = ''
  return url.toString()
}

function asError(value: unknown, fallback = '云端语音连接失败。'): Error {
  if (value instanceof Error) return value
  if (typeof value === 'string' && value) return new Error(value)
  return new Error(fallback)
}

function abortError(): DOMException {
  return new DOMException('已取消', 'AbortError')
}

function newStreamId(): string {
  const random = globalThis.crypto?.randomUUID?.()
  return random || `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * One response-scoped start/text/finish/cancel-v1 client. Browser cookies are
 * the only credentials; the endpoint never accepts URL/subprotocol secrets.
 */
export function createChatTtsWebSocket(options: ChatTtsStreamOptions = {}): ChatTtsWebSocketClient {
  const maxPendingTexts = Math.max(1, options.maxPendingTexts ?? 64)
  const maxPendingTextChars = Math.max(1, options.maxPendingTextChars ?? 100_000)
  const maxBufferedAmount = Math.max(0, options.maxBufferedAmount ?? 256 * 1024)
  const streamId = newStreamId()
  let phase: StreamPhase = 'idle'
  let socket: WebSocket | null = null
  let startPromise: Promise<void> | null = null
  let resolveStart: (() => void) | null = null
  let rejectStart: ((error: Error) => void) | null = null
  let startSent = false
  let finishRequested = false
  let finishSent = false
  let nextSequence = 0
  let windowSize = 8
  let pendingChars = 0
  if (options.text && options.text.length > maxPendingTextChars) throw new Error('云端语音排队文本过多。')
  let pending: string[] = options.text ? [options.text] : []
  let unacknowledged: number[] = []
  let pumpTimer: ReturnType<typeof setTimeout> | null = null
  let binaryChain = Promise.resolve()
  let binaryPending = 0
  let doneReceived = false
  pendingChars = options.text?.length ?? 0

  const onAbort = () => cancel()

  const clearPump = () => {
    if (pumpTimer !== null) clearTimeout(pumpTimer)
    pumpTimer = null
  }

  const forgetSocket = () => {
    const current = socket
    socket = null
    return current
  }

  const rejectReadiness = (error: Error) => {
    const reject = rejectStart
    resolveStart = null
    rejectStart = null
    reject?.(error)
  }

  const fail = (reason: unknown) => {
    if (phase === 'done' || phase === 'failed' || phase === 'cancelled') return
    phase = 'failed'
    clearPump()
    options.signal?.removeEventListener('abort', onAbort)
    const error = asError(reason)
    const current = forgetSocket()
    if (current && current.readyState < 2) current.close(1011, 'stream failed')
    rejectReadiness(error)
    options.onError?.(error)
  }

  const emitAudio = (chunk: ArrayBuffer) => {
    if (phase !== 'ready') return
    try {
      options.onAudioChunk?.(chunk)
    } catch (error) {
      fail(error)
    }
  }

  const schedulePump = () => {
    if (pumpTimer !== null || phase !== 'ready') return
    pumpTimer = setTimeout(() => {
      pumpTimer = null
      pump()
    }, 25)
  }

  const sendControl = (control: Record<string, unknown>) => {
    if (!socket || socket.readyState !== 1) throw new Error('云端语音连接已关闭。')
    socket.send(JSON.stringify(control))
  }

  const pump = () => {
    if (phase !== 'ready' || !socket || socket.readyState !== 1) return
    if (socket.bufferedAmount > maxBufferedAmount) {
      schedulePump()
      return
    }
    try {
      while (pending.length && unacknowledged.length < windowSize) {
        if (socket.bufferedAmount > maxBufferedAmount) {
          schedulePump()
          return
        }
        const text = pending[0]
        const sequence = nextSequence
        sendControl({ type: 'text', stream_id: streamId, sequence, text })
        pending.shift()
        pendingChars -= text.length
        nextSequence += 1
        unacknowledged.push(sequence)
      }
      if (finishRequested && !finishSent && pending.length === 0 && unacknowledged.length === 0) {
        sendControl({ type: 'finish', stream_id: streamId, sequence: nextSequence })
        finishSent = true
      }
    } catch (error) {
      fail(error)
    }
  }

  const handleControl = (data: string) => {
    let message: { type?: string; stream_id?: string; sequence?: number; window?: number; message?: string; error?: string }
    try {
      message = JSON.parse(data)
    } catch {
      fail('云端语音返回格式无效。')
      return
    }
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
      fail('云端语音返回格式无效。')
      return
    }
    if (message.type === 'error' || message.error) {
      fail(message.message || message.error || '云端语音连接失败。')
      return
    }
    if (message.stream_id !== streamId) {
      fail('云端语音流标识无效。')
      return
    }
    if (message.type === 'ready') {
      if (phase !== 'connecting') return
      const advertised = Number(message.window)
      windowSize = Number.isFinite(advertised) && advertised > 0 ? Math.min(32, Math.floor(advertised)) : 8
      phase = 'ready'
      try {
        options.onReady?.()
      } catch (error) {
        fail(error)
        return
      }
      pump()
      const resolve = resolveStart
      resolveStart = null
      rejectStart = null
      resolve?.()
      return
    }
    if (phase !== 'ready') return
    if (message.type === 'ack') {
      if (message.sequence !== unacknowledged[0]) {
        fail('云端语音确认序号无效。')
        return
      }
      unacknowledged.shift()
      pump()
      return
    }
    if (message.type === 'done') {
      if (doneReceived) return
      if (!finishSent) {
        fail('云端语音在完成前结束。')
        return
      }
      doneReceived = true
      clearPump()
      binaryChain = binaryChain.then(() => {
        if (phase !== 'ready') return
        phase = 'done'
        options.signal?.removeEventListener('abort', onAbort)
        const current = forgetSocket()
        if (current && current.readyState < 2) current.close(1000)
        options.onComplete?.()
      }).catch(() => {})
      return
    }
    fail('云端语音返回格式无效。')
  }

  const attachSocket = (current: WebSocket) => {
    current.binaryType = 'arraybuffer'
    current.onopen = () => {
      if (socket !== current || phase !== 'connecting') return
      try {
        startSent = true
        current.send(JSON.stringify({ type: 'start', stream_id: streamId, voice_id: options.voiceId, format: 'mp3' }))
      } catch (error) {
        fail(error)
      }
    }
    current.onmessage = (event) => {
      if (socket !== current || phase !== 'ready' && phase !== 'connecting') return
      if (event.data instanceof ArrayBuffer || event.data instanceof Blob) {
        if (doneReceived) return
        if (event.data instanceof ArrayBuffer && binaryPending === 0) {
          emitAudio(event.data)
          return
        }
        binaryPending += 1
        binaryChain = binaryChain.then(async () => {
          const chunk = event.data instanceof Blob ? await event.data.arrayBuffer() : event.data as ArrayBuffer
          if (socket === current) emitAudio(chunk)
        }).catch((error) => {
          if (socket === current) fail(error)
        }).finally(() => { binaryPending -= 1 })
        return
      }
      if (typeof event.data === 'string') handleControl(event.data)
      else fail('云端语音返回格式无效。')
    }
    current.onerror = () => {
      if (socket === current) fail('云端语音连接失败。')
    }
    current.onclose = (event) => {
      if (socket === current && !doneReceived) fail(`云端语音连接已关闭（${event.code}）。`)
    }
  }

  function start(): Promise<void> {
    if (startPromise) return startPromise
    if (phase === 'cancelled' || options.signal?.aborted) {
      phase = 'cancelled'
      return Promise.reject(abortError())
    }
    if (phase === 'failed') return Promise.reject(new Error('云端语音连接失败。'))
    phase = 'connecting'
    startPromise = new Promise<void>((resolve, reject) => {
      resolveStart = resolve
      rejectStart = reject
      try {
        const current = new WebSocket(streamUrl())
        socket = current
        attachSocket(current)
        options.signal?.addEventListener('abort', onAbort, { once: true })
      } catch (error) {
        fail(error)
      }
    })
    return startPromise
  }

  function cancel(code = 1000, reason = '') {
    if (phase === 'cancelled') return
    const wasActive = phase !== 'done' && phase !== 'failed'
    phase = 'cancelled'
    clearPump()
    options.signal?.removeEventListener('abort', onAbort)
    const current = forgetSocket()
    if (current && wasActive && startSent && current.readyState === 1) {
      try { current.send(JSON.stringify({ type: 'cancel', stream_id: streamId })) } catch {}
    }
    if (current && current.readyState < 2) current.close(code, reason)
    rejectReadiness(abortError())
    pending = []
    pendingChars = 0
    unacknowledged = []
  }

  return {
    get socket() { return socket },
    start,
    sendText(text: string) {
      if (!text) return
      if (phase === 'failed' || phase === 'done' || phase === 'cancelled') throw new Error('云端语音连接已关闭。')
      if (finishRequested) throw new Error('云端语音文本输入已完成。')
      if (pending.length >= maxPendingTexts || pendingChars + text.length > maxPendingTextChars) {
        throw new Error('云端语音排队文本过多。')
      }
      pending.push(text)
      pendingChars += text.length
      pump()
    },
    finish() {
      if (finishRequested || phase === 'done' || phase === 'cancelled') return
      if (phase === 'failed') return
      finishRequested = true
      pump()
    },
    cancel: () => cancel(),
    close: (code = 1000, reason = '') => cancel(code, reason),
    takePendingText() {
      const recovered = pending
      pending = []
      pendingChars = 0
      return recovered
    },
  }
}

export interface Mp3FrameAccumulator {
  readonly bufferedBytes: number
  push(chunk: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer>[]
  finish(): void
}

interface Mp3FrameAccumulatorOptions {
  maxId3Bytes?: number
  maxFrameBytes?: number
}

const MPEG1_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const MPEG2_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]

function mp3FrameLength(header: Uint8Array, maxFrameBytes: number): number {
  if (header.length < 4 || header[0] !== 0xff || (header[1] & 0xe0) !== 0xe0) throw new Error('MP3 音频同步无效。')
  const version = (header[1] >> 3) & 0x03
  const layer = (header[1] >> 1) & 0x03
  const bitrateIndex = (header[2] >> 4) & 0x0f
  const sampleRateIndex = (header[2] >> 2) & 0x03
  if ((version !== 3 && version !== 2) || layer !== 1) throw new Error('MP3 MPEG 版本或层级无效。')
  if (bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) throw new Error('MP3 码率或采样率无效。')
  const bitrate = version === 3 ? MPEG1_BITRATES[bitrateIndex] : MPEG2_BITRATES[bitrateIndex]
  const sampleRates = version === 3 ? [44100, 48000, 32000] : [22050, 24000, 16000]
  const sampleRate = sampleRates[sampleRateIndex]
  const padding = (header[2] >> 1) & 1
  const coefficient = version === 3 ? 144000 : 72000
  const length = Math.floor(coefficient * bitrate / sampleRate) + padding
  if (length <= 4 || length > maxFrameBytes) throw new Error('MP3 音频帧过大或长度无效。')
  return length
}

/** Validates a continuous MP3 byte stream and returns only complete frames. */
export function createMp3FrameAccumulator(options: Mp3FrameAccumulatorOptions = {}): Mp3FrameAccumulator {
  const maxId3Bytes = Math.max(0, options.maxId3Bytes ?? 1024 * 1024)
  const maxFrameBytes = Math.max(64, options.maxFrameBytes ?? 4096)
  let buffer = new Uint8Array(0)
  let offset = 0
  let atStart = true
  let id3Remaining = 0
  let finished = false

  return {
    get bufferedBytes() { return buffer.length - offset },
    push(chunk) {
      if (finished) throw new Error('MP3 音频流已完成。')
      const incoming = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk)
      if (!incoming.length) return []
      if (offset > 0) {
        buffer = buffer.slice(offset)
        offset = 0
      }
      const combined = new Uint8Array(buffer.length + incoming.length)
      combined.set(buffer)
      combined.set(incoming, buffer.length)
      buffer = combined
      const frames: Uint8Array<ArrayBuffer>[] = []

      while (offset < buffer.length) {
        if (id3Remaining) {
          const discarded = Math.min(id3Remaining, buffer.length - offset)
          id3Remaining -= discarded
          offset += discarded
          continue
        }
        if (atStart) {
          const prefix = String.fromCharCode(...buffer.subarray(offset, Math.min(offset + 3, buffer.length)))
          if (buffer.length - offset < 3 && 'ID3'.startsWith(prefix)) break
          if (buffer.length - offset >= 3 && prefix === 'ID3') {
            if (buffer.length - offset < 10) break
            const head = buffer.subarray(offset, offset + 10)
            if ((head[6] | head[7] | head[8] | head[9]) & 0x80) throw new Error('MP3 ID3 长度无效。')
            const tagBytes = 10 + (head[6] << 21 | head[7] << 14 | head[8] << 7 | head[9]) + ((head[5] & 0x10) ? 10 : 0)
            if (tagBytes > maxId3Bytes) throw new Error('MP3 ID3 标签过大。')
            offset += 10
            id3Remaining = tagBytes - 10
            atStart = false
            continue
          }
          atStart = false
        }
        if (buffer.length - offset < 2) {
          if (buffer[offset] === 0xff) break
          throw new Error('MP3 音频同步无效。')
        }
        if (buffer.length - offset < 4) {
          if (buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) throw new Error('MP3 音频同步无效。')
          break
        }
        const frameLength = mp3FrameLength(buffer.subarray(offset), maxFrameBytes)
        if (buffer.length - offset < frameLength) break
        frames.push(buffer.slice(offset, offset + frameLength))
        offset += frameLength
      }
      return frames
    },
    finish() {
      if (finished) return
      finished = true
      if (id3Remaining || offset < buffer.length) throw new Error('MP3 音频帧不完整。')
    },
  }
}

export interface Mp3MediaSourcePlayerOptions {
  maxQueuedBytes?: number
  onFirstAudio?: () => void
  onEnded?: () => void
  onError?: (error: Error) => void
}

export interface Mp3MediaSourcePlayer {
  readonly audio: HTMLAudioElement
  readonly url: string
  append(chunk: ArrayBuffer | Uint8Array): void
  play(): Promise<void>
  end(): void
  stop(): void
}

export function supportsMp3MediaSource(): boolean {
  return typeof window !== 'undefined' && typeof MediaSource !== 'undefined' &&
    typeof MediaSource.isTypeSupported === 'function' && MediaSource.isTypeSupported('audio/mpeg')
}

/** One MediaSource/SourceBuffer player for one continuous MP3 response. */
export function createMp3MediaSourcePlayer(
  audio?: HTMLAudioElement,
  options: Mp3MediaSourcePlayerOptions = {},
): Mp3MediaSourcePlayer {
  if (!supportsMp3MediaSource()) throw new Error('当前浏览器不支持流式语音播放。')
  const maxQueuedBytes = Math.max(4096, options.maxQueuedBytes ?? 4 * 1024 * 1024)
  const targetAudio = audio || new Audio()
  const mediaSource = new MediaSource()
  const url = URL.createObjectURL(mediaSource)
  const accumulator = createMp3FrameAccumulator()
  let sourceBuffer: SourceBuffer | null = null
  let active = true
  let serverDone = false
  let endOfStreamCalled = false
  let hasAppended = false
  let firstAudio = false
  let pendingBytes = 0
  let pending: Uint8Array<ArrayBuffer>[] = []

  const drain = () => {
    if (!active || !sourceBuffer || sourceBuffer.updating) return
    if (pending.length) {
      const frame = pending.shift()!
      pendingBytes -= frame.length
      try {
        sourceBuffer.appendBuffer(frame)
        hasAppended = true
      } catch (error) {
        fail(error)
      }
      return
    }
    if (serverDone && mediaSource.readyState === 'open' && !endOfStreamCalled) {
      if (!hasAppended) {
        fail('云端语音未返回音频。')
        return
      }
      try {
        endOfStreamCalled = true
        mediaSource.endOfStream()
      } catch (error) {
        fail(error)
      }
    }
  }

  const onUpdateEnd = () => {
    if (!active) return
    if (hasAppended && !firstAudio) {
      firstAudio = true
      try { options.onFirstAudio?.() } catch (error) { fail(error); return }
    }
    drain()
  }
  const onSourceError = () => fail('浏览器流式语音解码失败。')
  const onSourceOpen = () => {
    if (!active) return
    try {
      sourceBuffer = mediaSource.addSourceBuffer('audio/mpeg')
      sourceBuffer.addEventListener('updateend', onUpdateEnd)
      sourceBuffer.addEventListener('error', onSourceError)
      sourceBuffer.addEventListener('abort', onSourceError)
      drain()
    } catch (error) {
      fail(error)
    }
  }
  const onEnded = () => {
    if (!active) return
    const callback = options.onEnded
    stop()
    callback?.()
  }

  mediaSource.addEventListener('sourceopen', onSourceOpen)
  mediaSource.addEventListener('error', onSourceError)
  targetAudio.addEventListener('error', onSourceError)
  targetAudio.addEventListener('ended', onEnded)
  targetAudio.src = url

  function stop() {
    if (!active) return
    active = false
    pending = []
    pendingBytes = 0
    mediaSource.removeEventListener('sourceopen', onSourceOpen)
    mediaSource.removeEventListener('error', onSourceError)
    if (sourceBuffer) {
      sourceBuffer.removeEventListener('updateend', onUpdateEnd)
      sourceBuffer.removeEventListener('error', onSourceError)
      sourceBuffer.removeEventListener('abort', onSourceError)
    }
    sourceBuffer = null
    targetAudio.removeEventListener('error', onSourceError)
    targetAudio.removeEventListener('ended', onEnded)
    try { targetAudio.pause() } catch {}
    try { targetAudio.removeAttribute('src'); targetAudio.load() } catch {}
    URL.revokeObjectURL(url)
  }

  function fail(reason: unknown) {
    if (!active) return
    const error = asError(reason, '浏览器流式语音播放失败。')
    stop()
    options.onError?.(error)
  }

  return {
    audio: targetAudio,
    url,
    append(chunk) {
      if (!active) return
      if (serverDone) {
        fail('云端语音在完成后仍返回音频。')
        return
      }
      try {
        const frames = accumulator.push(chunk)
        for (const frame of frames) {
          pending.push(frame)
          pendingBytes += frame.length
        }
        if (pendingBytes > maxQueuedBytes) {
          fail('浏览器语音播放队列过大。')
          return
        }
        drain()
      } catch (error) {
        fail(error)
      }
    },
    async play() { await targetAudio.play() },
    end() {
      if (!active || serverDone) return
      try {
        accumulator.finish()
      } catch (error) {
        fail(error)
        return
      }
      serverDone = true
      drain()
    },
    stop,
  }
}

/** Plays a complete MP3 blob with the same cleanup contract as the stream player. */
export function createMp3BlobPlayer(blob: Blob, audio = new Audio()) {
  const url = URL.createObjectURL(blob)
  audio.src = url
  return {
    audio,
    url,
    stop() {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
    },
  }
}

export const createChatTtsStream = createChatTtsWebSocket
export const createMp3MsePlayer = createMp3MediaSourcePlayer
