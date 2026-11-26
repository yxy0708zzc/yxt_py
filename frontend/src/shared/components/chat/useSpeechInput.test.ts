import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSpeechInput } from './useSpeechInput'

type Result = { isFinal: boolean; 0: { transcript: string } }
class MockRecognition {
  static instances: MockRecognition[] = []
  lang = ''
  interimResults = false
  continuous = false
  onresult: ((event: { results: Result[] }) => void) | null = null
  onerror: ((event: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  start = vi.fn()
  abort = vi.fn()
  constructor() {
    MockRecognition.instances.push(this)
  }
  emit(...results: Result[]) {
    this.onresult?.({ results })
  }
}
const result = (transcript: string, isFinal: boolean): Result => ({
  isFinal,
  0: { transcript },
})
const current = () => MockRecognition.instances.at(-1)!

beforeEach(() => {
  MockRecognition.instances = []
  vi.stubGlobal('window', {
    isSecureContext: true,
    SpeechRecognition: MockRecognition,
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('useSpeechInput', () => {
  it('requests recognition from the click and previews interim without sending or changing draft', () => {
    const draft = ref('原有草稿')
    const speech = useSpeechInput(draft)
    speech.start()
    expect(current().start).toHaveBeenCalledOnce()
    expect(current()).toMatchObject({
      lang: 'zh-CN',
      interimResults: true,
      continuous: false,
    })
    current().emit(result('临时识别', false))
    expect(speech.interim.value).toBe('临时识别')
    expect(draft.value).toBe('原有草稿')
    current().emit(result('最终内容', true))
    expect(draft.value).toBe('原有草稿 最终内容')
    expect(speech.interim.value).toBe('')
    draft.value += ' 手动修改'
    current().emit(result('最终内容', true), result('第二句', true))
    expect(draft.value).toBe('原有草稿 最终内容 手动修改 第二句')
    current().onend?.()
    expect(speech.listening.value).toBe(false)
    expect(speech.error.value).toBe('')
  })

  it('rejects public HTTP before instantiating recognition and explains HTTPS fallback', () => {
    vi.stubGlobal('window', {
      isSecureContext: false,
      location: { protocol: 'http:', hostname: 'example.com' },
      SpeechRecognition: MockRecognition,
    })
    const speech = useSpeechInput(ref(''))
    speech.start()
    expect(MockRecognition.instances).toHaveLength(0)
    expect(speech.error.value).toContain('公网 HTTP')
    expect(speech.error.value).toContain('HTTPS')
  })

  it('handles unsupported browser, permission, silence, microphone and network errors', () => {
    const speech = useSpeechInput(ref(''))
    vi.stubGlobal('window', { isSecureContext: true })
    speech.start()
    expect(speech.error.value).toContain('不支持语音识别')
    vi.stubGlobal('window', {
      isSecureContext: true,
      webkitSpeechRecognition: MockRecognition,
    })
    for (const [code, message] of [
      ['not-allowed', '权限被拒绝'],
      ['audio-capture', '麦克风'],
      ['network', '网络'],
      ['no-speech', '未检测到语音'],
    ]) {
      speech.start()
      current().onerror?.({ error: code })
      expect(speech.error.value).toContain(message)
      expect(speech.listening.value).toBe(false)
    }
    speech.start()
    current().onend?.()
    expect(speech.error.value).toContain('未检测到语音')
  })

  it('cancels and ignores late results across sessions without deleting the existing draft', () => {
    const draft = ref('原有')
    const speech = useSpeechInput(draft)
    speech.start()
    const old = current()
    const lateResult = old.onresult
    speech.cancel()
    expect(old.abort).toHaveBeenCalledOnce()
    lateResult?.({ results: [result('迟到内容', true)] })
    old.onend?.()
    expect(draft.value).toBe('原有')
    expect(speech.listening.value).toBe(false)
    speech.start()
    current().emit(result('新的语音', true))
    expect(draft.value).toBe('原有 新的语音')
  })
})
