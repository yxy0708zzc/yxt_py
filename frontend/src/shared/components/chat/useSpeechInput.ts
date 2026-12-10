import { ref, type Ref } from 'vue'

// SpeechRecognition is not declared in every TypeScript DOM library (and is vendor-prefixed in Safari).
interface RecognitionResult {
  isFinal: boolean
  0: { transcript: string }
}
interface RecognitionEvent {
  results: ArrayLike<RecognitionResult>
}
interface RecognitionErrorEvent {
  error: string
}
interface Recognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: RecognitionEvent) => void) | null
  onerror: ((event: RecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionConstructor = new () => Recognition

type SpeechWindow = Window & {
  SpeechRecognition?: RecognitionConstructor
  webkitSpeechRecognition?: RecognitionConstructor
}

function secureContext() {
  if (typeof window === 'undefined') return false
  if (typeof window.isSecureContext === 'boolean') return window.isSecureContext
  const { protocol, hostname } = window.location
  return (
    protocol === 'https:' ||
    (protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname))
  )
}

function errorMessage(error: string) {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '麦克风权限被拒绝，请在浏览器设置中允许麦克风访问后重试。'
    case 'audio-capture':
      return '未检测到可用麦克风，请检查设备及系统权限。'
    case 'network':
      return '语音识别网络连接失败，请检查网络后重试或使用文字输入。'
    case 'no-speech':
      return '未检测到语音，请靠近麦克风后重试。'
    case 'language-not-supported':
      return '当前浏览器不支持中文语音识别，请使用文字输入。'
    default:
      return '语音识别失败，请重试或使用文字输入。'
  }
}

/** Speech recognition changes a draft, never sends a message. */
export function useSpeechInput(draft: Ref<string>) {
  const listening = ref(false)
  const interim = ref('')
  const error = ref('')
  let recognition: Recognition | null = null
  let receivedFinal = false
  let finals = new Map<number, string>()

  function cancel() {
    const current = recognition
    recognition = null
    listening.value = false
    interim.value = ''
    error.value = ''
    finals = new Map()
    if (current) {
      current.onresult = null
      current.onerror = null
      current.onend = null
      current.abort()
    }
  }

  function start() {
    if (listening.value) return
    error.value = ''
    interim.value = ''
    if (!secureContext()) {
      error.value =
        '当前公网 HTTP 页面不是安全上下文，无法使用麦克风；请通过 HTTPS 访问或改用文字输入。'
      return
    }
    const browser = window as SpeechWindow
    const Constructor = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
    if (!Constructor) {
      error.value = '当前浏览器不支持语音识别，请使用文字输入或换用支持的浏览器。'
      return
    }
    let current: Recognition | null = null
    try {
      current = new Constructor()
      const session = current
      session.lang = 'zh-CN'
      session.interimResults = true
      session.continuous = false
      receivedFinal = false
      finals = new Map()
      session.onresult = (event) => {
        if (recognition !== session) return
        const preview: string[] = []
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i]
          const text = result[0]?.transcript?.trim() ?? ''
          if (result.isFinal) {
            if (text && !finals.has(i)) {
              // Append only new final results. Keep any manual edits made during recording.
              draft.value += `${draft.value && !/\s$/.test(draft.value) ? ' ' : ''}${text}`
              receivedFinal = true
              finals.set(i, text)
            }
          } else if (text) {
            preview.push(text)
          }
        }
        interim.value = preview.join(' ')
      }
      session.onerror = (event) => {
        if (recognition !== session) return
        error.value = errorMessage(event.error)
        // Browser errors generally end recognition, but some engines never fire onend.
        finish(session)
      }
      session.onend = () => {
        if (recognition !== session) return
        if (!receivedFinal && !error.value) error.value = errorMessage('no-speech')
        finish(session)
      }
      recognition = session
      listening.value = true
      // Calling start in the user's click handler prompts for microphone permission.
      session.start()
    } catch (cause) {
      if (current) finish(current)
      error.value =
        cause instanceof DOMException && cause.name === 'NotAllowedError'
          ? errorMessage('not-allowed')
          : '无法启动语音识别，请检查麦克风及浏览器设置后重试。'
    }
  }

  /** 按住说话：松开时优雅收尾，让引擎把最后一句作为 final 结果吐出来。 */
  function stop() {
    const current = recognition
    if (!current) return
    interim.value = ''
    try {
      current.stop()
    } catch {
      finish(current)
    }
    // 个别引擎 stop 后不再触发 onend，兜底一次。
    setTimeout(() => {
      if (recognition === current) finish(current)
    }, 1200)
  }

  function finish(current: Recognition) {
    if (recognition !== current) return
    recognition = null
    current.onresult = null
    current.onerror = null
    current.onend = null
    listening.value = false
    interim.value = ''
    current.abort()
  }

  return { listening, interim, error, start, stop, cancel }
}
