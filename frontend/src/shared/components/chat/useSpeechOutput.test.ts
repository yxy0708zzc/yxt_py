// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { speechCapability } from '../../api/speechCapability'

const tts = vi.hoisted(() => ({
  requestChatTts: vi.fn(),
  createChatTtsWebSocket: vi.fn(),
  createMp3MediaSourcePlayer: vi.fn(),
  createMp3BlobPlayer: vi.fn(),
  supportsMp3MediaSource: vi.fn(),
}))
const loadSpeechCapability = vi.hoisted(() => vi.fn())
vi.mock('../../api/chatTts', () => tts)
vi.mock('../../api/speechCapability', async (load) => ({
  ...(await load<typeof import('../../api/speechCapability')>()),
  loadSpeechCapability,
}))
import { useSpeechOutput } from './useSpeechOutput'

const speak = vi.fn()
const cancel = vi.fn()
const voices = vi.fn(() => [
  { lang: 'en-US', name: 'English' },
  { lang: 'zh-CN', name: '普通话' },
])

class MockUtterance {
  lang = ''
  voice: SpeechSynthesisVoice | null = null
  text: string
  constructor(text: string) { this.text = text }
}

class MockAudio {
  static instances: MockAudio[] = []
  src = ''
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  play = vi.fn(() => Promise.resolve())
  pause = vi.fn()
  load = vi.fn()
  removeAttribute = vi.fn()
  constructor() { MockAudio.instances.push(this) }
}

interface FakeStreamOptions {
  text?: string
  voiceId?: string
  onAudioChunk?: (chunk: ArrayBuffer) => void
  onComplete?: () => void
  onError?: (error: Error) => void
}
interface FakePlayerOptions {
  onFirstAudio?: () => void
  onEnded?: () => void
  onError?: (error: Error) => void
}

const streamOptions: FakeStreamOptions[] = []
const playerOptions: FakePlayerOptions[] = []
const streamClients: Array<{
  socket: object
  start: ReturnType<typeof vi.fn>
  sendText: ReturnType<typeof vi.fn>
  finish: ReturnType<typeof vi.fn>
  cancel: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  takePendingText: ReturnType<typeof vi.fn>
}> = []
const streamPlayers: Array<{
  audio: MockAudio
  url: string
  append: ReturnType<typeof vi.fn>
  play: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
}> = []

function setCloud(streaming = false) {
  speechCapability().value = {
    tts: {
      enabled: true,
      voiceId: 'vivi-id',
      voiceLabel: 'vivi 2.0',
      streaming: streaming
        ? { enabled: true, format: 'audio/mpeg', window: 2, protocol: 'start-text-finish-cancel-v1' }
        : { enabled: false },
    },
    asr: { enabled: false },
  }
}

function enableCloud(streaming = false) {
  setCloud(streaming)
  const output = useSpeechOutput()
  output.toggle()
  return output
}

beforeEach(() => {
  localStorage.clear()
  MockAudio.instances = []
  streamOptions.length = 0
  playerOptions.length = 0
  streamClients.length = 0
  streamPlayers.length = 0
  speechCapability().value = { tts: { enabled: false }, asr: { enabled: false, reason: 'not_configured' } }
  speak.mockClear()
  cancel.mockClear()
  voices.mockClear()
  loadSpeechCapability.mockReset().mockImplementation(async () => speechCapability().value)
  tts.requestChatTts.mockReset()
  tts.createChatTtsWebSocket.mockReset().mockImplementation((options: FakeStreamOptions) => {
    streamOptions.push(options)
    const client = {
      socket: {}, start: vi.fn(() => Promise.resolve()), sendText: vi.fn(), finish: vi.fn(), cancel: vi.fn(), close: vi.fn(), takePendingText: vi.fn(() => []),
    }
    streamClients.push(client)
    return client
  })
  tts.createMp3MediaSourcePlayer.mockReset().mockImplementation((_audio: unknown, options: FakePlayerOptions) => {
    playerOptions.push(options)
    const audio = new MockAudio()
    const player = { audio, url: 'blob:stream', append: vi.fn(), play: vi.fn(() => audio.play()), end: vi.fn(), stop: vi.fn() }
    streamPlayers.push(player)
    return player
  })
  tts.createMp3BlobPlayer.mockReset().mockImplementation(() => {
    const audio = new MockAudio()
    return { audio, url: 'blob:complete', stop: vi.fn() }
  })
  tts.supportsMp3MediaSource.mockReset().mockReturnValue(false)
  vi.stubGlobal('speechSynthesis', { speak, cancel, getVoices: voices })
  vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance)
  vi.stubGlobal('Audio', MockAudio)
  vi.stubGlobal('WebSocket', class {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('voice preferences and browser speech', () => {
  it('starts disabled and persists an enabled choice across instances', () => {
    const first = useSpeechOutput()
    expect(first.enabled.value).toBe(false)
    first.toggle()
    expect(first.enabled.value).toBe(true)
    expect(useSpeechOutput().enabled.value).toBe(true)
    first.toggle()
    expect(useSpeechOutput().enabled.value).toBe(false)
  })

  it('lists Chinese voices, persists the selected voice, and previews it on demand', () => {
    const output = useSpeechOutput()
    expect(output.voices.value.map((voice) => voice.name)).toEqual(['普通话'])
    expect(output.voices.value[0].kind).toBe('browser')
    output.selectVoice('zh-CN|普通话')
    expect(localStorage.getItem('yixintong_speech_voice')).toBe('zh-CN|普通话')
    output.preview()
    expect(speak).toHaveBeenCalledOnce()
    expect(speak.mock.calls[0][0]).toMatchObject({ text: '这是语音播报试听。', voice: { name: '普通话' } })
  })

  it('reads completed Markdown replies as Chinese plain text and replaces an earlier utterance', () => {
    const output = useSpeechOutput()
    output.toggle()
    output.speak('**你好**，[政策](https://example.com)')
    expect(speak).toHaveBeenCalledOnce()
    expect(speak.mock.calls[0][0]).toMatchObject({ text: '你好，政策', lang: 'zh-CN', voice: { name: '普通话' } })
    output.speak('下一条')
    expect(cancel).toHaveBeenCalledTimes(2)
    expect(speak.mock.calls[1][0].text).toBe('下一条')
  })

  it('restores a saved choice after voices load asynchronously and falls back when missing', () => {
    localStorage.setItem('yixintong_speech_voice', 'zh-HK|粤语')
    let available = [{ lang: 'en-US', name: 'English' }]
    const listeners = new Set<() => void>()
    vi.stubGlobal('speechSynthesis', {
      speak, cancel, getVoices: () => available,
      addEventListener: (_event: string, callback: () => void) => listeners.add(callback),
      removeEventListener: (_event: string, callback: () => void) => listeners.delete(callback),
    })
    const output = useSpeechOutput()
    expect(output.voices.value).toHaveLength(0)
    available = [{ lang: 'zh-HK', name: '粤语' }]
    for (const callback of listeners) callback()
    expect(output.selectedVoiceId.value).toBe('zh-HK|粤语')
    output.toggle()
    output.speak('你好')
    expect(speak.mock.calls[0][0]).toMatchObject({ lang: 'zh-HK', voice: { name: '粤语' } })
  })

  it('keeps the saved voice preference while the browser list is temporarily empty', () => {
    localStorage.setItem('yixintong_speech_voice', 'zh-HK|粤语')
    const output = useSpeechOutput()
    output.refreshVoices()
    expect(localStorage.getItem('yixintong_speech_voice')).toBe('zh-HK|粤语')
    expect(output.selectedVoiceId.value).toBe('zh-HK|粤语')
  })

  it('does not speak while disabled or after disabling, and reports unsupported browsers', () => {
    const output = useSpeechOutput()
    output.speak('不要播报')
    expect(speak).not.toHaveBeenCalled()
    output.toggle()
    output.speak('可以播报')
    output.toggle()
    expect(cancel).toHaveBeenCalled()
    output.speak('不要再播报')
    expect(speak).toHaveBeenCalledOnce()
    vi.unstubAllGlobals()
    const unsupported = useSpeechOutput()
    unsupported.toggle()
    expect(unsupported.enabled.value).toBe(false)
    expect(unsupported.error.value).toContain('不支持语音播报')
  })
})

describe('complete POST compatibility and fallback', () => {
  it('requests cloud TTS for a selected cloud voice during preview when streaming is unsupported', async () => {
    setCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(false)
    tts.requestChatTts.mockResolvedValueOnce(new Blob(['audio'], { type: 'audio/mpeg' }))
    const output = useSpeechOutput()
    await vi.waitFor(() => expect(output.voices.value[0]?.id).toBe('vivi-id'))
    output.selectVoice('vivi-id')
    output.preview()
    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledWith(expect.objectContaining({ text: '这是语音播报试听。', voiceId: 'vivi-id' })))
    expect(tts.createChatTtsWebSocket).not.toHaveBeenCalled()
    expect(speak).not.toHaveBeenCalled()
    output.stop()
  })

  it('preserves sentence POST/blob serialization when server streaming is off', async () => {
    const output = enableCloud(false)
    tts.requestChatTts.mockResolvedValue(new Blob(['audio'], { type: 'audio/mpeg' }))
    output.enqueue('第一句。')
    output.enqueue('第二句。')
    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledTimes(1))
    expect(tts.createChatTtsWebSocket).not.toHaveBeenCalled()
    const audio = MockAudio.instances.at(-1)!
    audio.onended?.()
    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledTimes(2))
    expect(tts.requestChatTts.mock.calls[1][0].text).toBe('第二句。')
    output.stop()
  })

  it('requires both WebSocket and verified MSE in addition to server capability', async () => {
    setCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    vi.stubGlobal('WebSocket', undefined)
    tts.requestChatTts.mockResolvedValue(new Blob(['audio'], { type: 'audio/mpeg' }))
    const output = useSpeechOutput()
    output.preview()
    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledOnce())
    expect(tts.createChatTtsWebSocket).not.toHaveBeenCalled()
    output.stop()
  })

  it('falls back to Chinese browser speech when complete Blob playback cannot decode', async () => {
    setCloud(false)
    tts.requestChatTts.mockResolvedValueOnce(new Blob(['not-audio'], { type: 'audio/mpeg' }))
    const output = useSpeechOutput()
    output.preview()
    await vi.waitFor(() => expect(tts.createMp3BlobPlayer).toHaveBeenCalledOnce())
    MockAudio.instances.at(-1)!.onerror?.()
    expect(speak).toHaveBeenCalledOnce()
    expect(speak.mock.calls[0][0].text).toBe('这是语音播报试听。')
    expect(output.error.value).not.toContain('浏览器阻止')
    output.stop()
  })
})

describe('persistent streaming response', () => {
  it('uses one stream and player for multiple sentences without sentence POSTs, then finishes once', () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    output.enqueue('第一句。')
    output.enqueue('第二句。')
    output.finish()

    expect(tts.createChatTtsWebSocket).toHaveBeenCalledOnce()
    expect(tts.createMp3MediaSourcePlayer).toHaveBeenCalledOnce()
    expect(streamOptions[0]).toMatchObject({ text: '第一句。', voiceId: 'vivi-id' })
    expect(streamClients[0].start).toHaveBeenCalledOnce()
    expect(streamClients[0].sendText).toHaveBeenCalledOnce()
    expect(streamClients[0].sendText).toHaveBeenCalledWith('第二句。')
    expect(streamClients[0].finish).toHaveBeenCalledOnce()
    expect(tts.requestChatTts).not.toHaveBeenCalled()

    const chunk = new Uint8Array([1, 2]).buffer
    streamOptions[0].onAudioChunk?.(chunk)
    expect(streamPlayers[0].append).toHaveBeenCalledWith(chunk)
    streamOptions[0].onComplete?.()
    expect(streamPlayers[0].end).toHaveBeenCalledOnce()
    output.finish()
    expect(streamClients[0].finish).toHaveBeenCalledOnce()
    output.stop()
  })

  it('uses streaming for preview and explicitly finishes it', () => {
    setCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    const output = useSpeechOutput()
    output.preview()
    expect(streamOptions[0].text).toBe('这是语音播报试听。')
    expect(streamClients[0].finish).toHaveBeenCalledOnce()
    expect(tts.requestChatTts).not.toHaveBeenCalled()
    expect(speak).not.toHaveBeenCalled()
    output.stop()
  })

  it('stops a failed stream before any audio and falls back to one complete POST for all text', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    tts.requestChatTts.mockResolvedValueOnce(new Blob(['audio'], { type: 'audio/mpeg' }))
    output.enqueue('第一句。')
    output.enqueue('第二句。')
    streamOptions[0].onError?.(new Error('stream failed'))

    expect(streamClients[0].cancel).toHaveBeenCalledOnce()
    expect(streamPlayers[0].stop).toHaveBeenCalled()
    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledOnce())
    expect(tts.requestChatTts.mock.calls[0][0].text).toBe('第一句。第二句。')
    expect(speak).not.toHaveBeenCalled()
    output.stop()
  })

  it('splits large pre-audible fallback text into POST requests of at most 500 characters', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    tts.requestChatTts.mockResolvedValue(new Blob(['audio'], { type: 'audio/mpeg' }))
    const long = '长'.repeat(300)
    output.enqueue(`${long}。`)
    output.enqueue(`${long}。`)
    streamOptions[0].onError?.(new Error('stream failed'))

    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledOnce())
    MockAudio.instances.at(-1)!.onended?.()
    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledTimes(2))
    expect(tts.requestChatTts.mock.calls[0][0].text).toBe(`${long}。`)
    expect(tts.requestChatTts.mock.calls[1][0].text).toBe(`${long}。`)
    expect(speak).not.toHaveBeenCalled()
    output.stop()
  })

  it('after audible playback, an ambiguous failure stops with a manual-recovery error instead of silently dropping text', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    output.enqueue('已经播放。')
    output.enqueue('无法判断是否播放。')
    streamClients[0].takePendingText.mockReturnValue([])
    playerOptions[0].onFirstAudio?.()
    await Promise.resolve()
    streamOptions[0].onError?.(new Error('late failure'))

    await vi.waitFor(() => expect(output.error.value).toContain('播报已中断'))
    expect(tts.requestChatTts).not.toHaveBeenCalled()
    expect(speak).not.toHaveBeenCalled()
    expect(streamClients[0].cancel).toHaveBeenCalledOnce()
    output.stop()
  })

  it('treats parser/MSE errors as stream failure and falls back to browser speech if POST also fails', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    tts.requestChatTts.mockRejectedValueOnce(new Error('POST failed'))
    output.enqueue('需要回退的回答。')
    playerOptions[0].onError?.(new Error('append failed'))

    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(speak).toHaveBeenCalledOnce())
    expect(speak.mock.calls[0][0].text).toBe('需要回退的回答。')
    expect(streamClients[0].cancel).toHaveBeenCalledOnce()
    output.stop()
  })

  it('falls back to browser speech when first streaming playback cannot start', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    tts.requestChatTts.mockRejectedValueOnce(new Error('POST failed'))
    output.enqueue('播放失败也要读完。')
    streamPlayers[0].play.mockRejectedValueOnce(new Error('playback failed'))
    playerOptions[0].onFirstAudio?.()

    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(speak).toHaveBeenCalledOnce())
    expect(speak.mock.calls[0][0].text).toBe('播放失败也要读完。')
    output.stop()
  })

  it('does not replay audible text and recovers only unsent queued text after a later failure', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    tts.requestChatTts.mockResolvedValueOnce(new Blob(['audio'], { type: 'audio/mpeg' }))
    output.enqueue('已经播放。')
    output.enqueue('仍在排队。')
    streamClients[0].takePendingText.mockReturnValue(['仍在排队。'])
    playerOptions[0].onFirstAudio?.()
    await Promise.resolve()
    streamOptions[0].onError?.(new Error('late failure'))

    await vi.waitFor(() => expect(tts.requestChatTts).toHaveBeenCalledOnce())
    expect(tts.requestChatTts.mock.calls[0][0].text).toBe('仍在排队。')
    expect(tts.requestChatTts.mock.calls[0][0].text).not.toContain('已经播放')
    output.stop()
  })

  it('keeps NotAllowedError distinct and retries the same audio from the preview user gesture', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    output.enqueue('等待手势。')
    streamPlayers[0].play.mockRejectedValueOnce(new DOMException('gesture required', 'NotAllowedError'))
    playerOptions[0].onFirstAudio?.()

    await vi.waitFor(() => expect(output.error.value).toContain('浏览器阻止'))
    expect(tts.requestChatTts).not.toHaveBeenCalled()
    expect(speak).not.toHaveBeenCalled()
    expect(streamClients[0].cancel).not.toHaveBeenCalled()
    expect(streamPlayers[0].stop).not.toHaveBeenCalled()

    streamPlayers[0].play.mockResolvedValueOnce(undefined)
    output.preview()
    await vi.waitFor(() => expect(output.error.value).toBe(''))
    expect(streamPlayers[0].play).toHaveBeenCalledTimes(2)
    expect(tts.createChatTtsWebSocket).toHaveBeenCalledOnce()
    expect(tts.requestChatTts).not.toHaveBeenCalled()
    output.stop()
  })

  it('buffers enqueued sentences until capability loads, then starts one stream with all of them', async () => {
    let resolveCapability!: (value: ReturnType<typeof speechCapability>['value']) => void
    loadSpeechCapability.mockImplementation(() => new Promise((resolve) => { resolveCapability = resolve }))
    const output = useSpeechOutput()
    output.toggle()
    tts.supportsMp3MediaSource.mockReturnValue(true)
    output.enqueue('第一句。')
    output.enqueue('第二句。')
    expect(tts.createChatTtsWebSocket).not.toHaveBeenCalled()

    setCloud(true)
    resolveCapability(speechCapability().value)
    await vi.waitFor(() => expect(tts.createChatTtsWebSocket).toHaveBeenCalledOnce())
    expect(streamOptions[0].text).toBe('第一句。')
    expect(streamClients[0].sendText).toHaveBeenCalledWith('第二句。')
    output.stop()
  })

  it('routes replies to browser speech when a browser voice is selected even while cloud is enabled', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    output.selectVoice('zh-CN|普通话')
    expect(output.cloudActive.value).toBe(false)
    output.enqueue('选中文人声。')
    expect(tts.createChatTtsWebSocket).not.toHaveBeenCalled()
    expect(tts.requestChatTts).not.toHaveBeenCalled()
    output.speak('选中文人声。')
    expect(speak).toHaveBeenCalledOnce()
    expect(speak.mock.calls[0][0].voice).toMatchObject({ name: '普通话' })
  })

  it('invalidates the stream on stop and ignores late audio, errors, and completion', async () => {
    const output = enableCloud(true)
    tts.supportsMp3MediaSource.mockReturnValue(true)
    output.enqueue('旧回答。')
    const oldOptions = streamOptions[0]
    output.stop()
    expect(streamClients[0].cancel).toHaveBeenCalledOnce()
    expect(streamPlayers[0].stop).toHaveBeenCalled()

    oldOptions.onAudioChunk?.(new Uint8Array([1]).buffer)
    oldOptions.onComplete?.()
    oldOptions.onError?.(new Error('late'))
    await Promise.resolve()
    expect(streamPlayers[0].append).not.toHaveBeenCalled()
    expect(streamPlayers[0].end).not.toHaveBeenCalled()
    expect(tts.requestChatTts).not.toHaveBeenCalled()
    expect(speak).not.toHaveBeenCalled()
  })
})
