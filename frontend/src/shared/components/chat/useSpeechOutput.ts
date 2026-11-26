import { onBeforeUnmount, ref, computed } from 'vue'
import {
  createChatTtsWebSocket,
  createMp3BlobPlayer,
  createMp3MediaSourcePlayer,
  requestChatTts,
  supportsMp3MediaSource,
  type ChatTtsWebSocketClient,
  type Mp3MediaSourcePlayer,
} from '../../api/chatTts'
import { loadSpeechCapability, speechCapability } from '../../api/speechCapability'
import { renderChatMarkdown } from '../../utils/chatMarkdown'

const preferenceKey = 'yixintong_speech_output'
const voicePreferenceKey = 'yixintong_speech_voice'
export interface SpeechVoiceOption { id: string; name: string; lang: string; voice?: SpeechSynthesisVoice; kind: 'browser' | 'cloud' }
function speechText(markdown: string) {
  const template = document.createElement('template')
  template.innerHTML = renderChatMarkdown(markdown)
  template.content.querySelectorAll('pre, code, img').forEach((node) => node.remove())
  return (template.content.textContent ?? '').replace(/\s+/g, ' ').trim()
}
function voiceId(voice: SpeechSynthesisVoice) { return `${voice.lang}|${voice.name}` }
function chineseVoices() {
  if (!window.speechSynthesis) return []
  return window.speechSynthesis.getVoices().filter((voice) => /^(zh|cmn)(?:-|$)/i.test(voice.lang)).map((voice) => ({ id: voiceId(voice), name: voice.name, lang: voice.lang, voice, kind: 'browser' as const }))
}
function cloudVoice(): SpeechVoiceOption[] {
  const tts = speechCapability().value.tts
  if (!tts.enabled || !tts.voiceId || !tts.voiceLabel) return []
  return [{ id: tts.voiceId, name: tts.voiceLabel, lang: '云端', kind: 'cloud' }]
}
function isAutoplayRejection(error: unknown) {
  return error instanceof DOMException && error.name === 'NotAllowedError' ||
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'NotAllowedError'
}

interface ResponseState {
  id: number
  voiceId?: string
  preview: boolean
  mode: 'stream' | 'post'
  inputFinished: boolean
  finishSent: boolean
  allText: string[]
  pendingPost: string[]
  activePostText: string
  postBusy: boolean
  awaitingRetry: boolean
  streamAudible: boolean
  recovering: boolean
  playbackAttempt: number
  client: ChatTtsWebSocketClient | null
  player: Mp3MediaSourcePlayer | null
  blobPlayer: ReturnType<typeof createMp3BlobPlayer> | null
  controller: AbortController | null
}

const POST_SEGMENT_LIMIT = 500

function chunkPostText(items: string[]): string[] {
  const segments: string[] = []
  let current = ''
  for (const item of items) {
    let remaining = item
    while (remaining.length > POST_SEGMENT_LIMIT) {
      if (current) { segments.push(current); current = '' }
      segments.push(remaining.slice(0, POST_SEGMENT_LIMIT))
      remaining = remaining.slice(POST_SEGMENT_LIMIT)
    }
    if (!remaining) continue
    const joined = current ? `${current}${remaining}` : remaining
    if (joined.length <= POST_SEGMENT_LIMIT) { current = joined; continue }
    segments.push(current)
    current = remaining
  }
  if (current) segments.push(current)
  return segments
}

export function useSpeechOutput() {
  const enabled = ref(window.localStorage.getItem(preferenceKey) === 'true')
  const error = ref('')
  const voices = ref<SpeechVoiceOption[]>([...cloudVoice(), ...chineseVoices()])
  const selectedVoiceId = ref(window.localStorage.getItem(voicePreferenceKey) || '')
  const cloudEnabled = computed(() => speechCapability().value.tts.enabled)
  const cloudActive = computed(() => cloudEnabled.value && selectedOption()?.kind === 'cloud')
  let onVoicesChanged: (() => void) | null = null
  let generation = 0
  let response: ResponseState | null = null
  let capabilityLoaded = false
  let preCapabilityText: string[] = []

  function refreshVoices() { voices.value = [...cloudVoice(), ...chineseVoices()] }
  if (window.speechSynthesis) { onVoicesChanged = refreshVoices; window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices) }
  onBeforeUnmount(() => { if (onVoicesChanged) window.speechSynthesis?.removeEventListener?.('voiceschanged', onVoicesChanged); stop() })
  function flushPreCapability() {
    if (capabilityLoaded) return
    capabilityLoaded = true
    refreshVoices()
    const buffered = preCapabilityText.splice(0)
    if (!enabled.value || !cloudActive.value || !buffered.length) return
    const option = selectedOption()
    const state = startCloudResponse(buffered.shift()!, option?.kind === 'cloud' ? option.id : undefined, false)
    for (const text of buffered) appendText(state, text)
  }
  void loadSpeechCapability().then(flushPreCapability)

  function selectedVoice() { return voices.value.find((item) => item.id === selectedVoiceId.value)?.voice ?? voices.value.find((item) => item.kind === 'browser')?.voice ?? null }
  function selectedOption() { return voices.value.find((item) => item.id === selectedVoiceId.value) ?? voices.value[0] }
  function active(state: ResponseState) { return response === state && generation === state.id }
  function canStream() {
    const streaming = speechCapability().value.tts.streaming
    return Boolean(streaming?.enabled) &&
      (!streaming?.format || streaming.format === 'audio/mpeg') &&
      (!streaming?.protocol || streaming.protocol === 'start-text-finish-cancel-v1') &&
      typeof WebSocket === 'function' && supportsMp3MediaSource()
  }
  function speakText(text: string) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || !text.trim()) return
    const utterance = new SpeechSynthesisUtterance(text)
    const voice = selectedVoice()
    utterance.lang = voice?.lang || 'zh-CN'
    utterance.voice = voice
    window.speechSynthesis.speak(utterance)
  }
  function clearBlobHandlers(state: ResponseState) {
    if (!state.blobPlayer) return
    state.blobPlayer.audio.onended = null
    state.blobPlayer.audio.onerror = null
  }
  function stop() {
    generation += 1
    const state = response
    response = null
    if (state) {
      state.controller?.abort()
      state.controller = null
      state.client?.cancel()
      state.client = null
      state.player?.stop()
      state.player = null
      clearBlobHandlers(state)
      state.blobPlayer?.stop()
      state.blobPlayer = null
      state.pendingPost = []
      state.awaitingRetry = false
    }
    window.speechSynthesis?.cancel()
  }
  function toggle() {
    error.value = ''
    if (!enabled.value && (!window.speechSynthesis || !window.SpeechSynthesisUtterance) && !cloudEnabled.value) {
      error.value = '当前浏览器不支持语音播报，请换用支持的浏览器。'
      return
    }
    enabled.value = !enabled.value
    window.localStorage.setItem(preferenceKey, String(enabled.value))
    if (!enabled.value) stop()
  }
  function selectVoice(id: string) {
    if (id && !voices.value.some((item) => item.id === id)) return
    selectedVoiceId.value = id
    if (id) window.localStorage.setItem(voicePreferenceKey, id)
    else window.localStorage.removeItem(voicePreferenceKey)
  }

  const silentAudioData = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAESsAAABAAgAZGF0YQAAAAA='
  function primeAudioPlayback() {
    const primed = new Audio(silentAudioData)
    primed.muted = true
    primed.volume = 0
    const playback = primed.play()
    playback?.then(() => { primed.pause(); primed.currentTime = 0 }).catch(() => {})
  }

  function completeResponse(state: ResponseState) {
    if (!active(state)) return
    state.client = null
    state.player = null
    state.blobPlayer = null
    state.controller = null
    response = null
  }

  function pumpPost(state: ResponseState) {
    if (!active(state) || state.mode !== 'post' || state.postBusy || state.awaitingRetry) return
    if (!state.pendingPost.length) {
      if (state.inputFinished) completeResponse(state)
      return
    }
    const text = state.pendingPost.shift()!
    state.postBusy = true
    state.activePostText = text
    const controller = new AbortController()
    state.controller = controller
    requestChatTts({ text, voiceId: state.voiceId, signal: controller.signal }).then((blob) => {
      if (!active(state) || state.controller !== controller) return
      try {
        const player = createMp3BlobPlayer(blob)
        state.blobPlayer = player
        player.audio.onended = () => {
          if (!active(state) || state.blobPlayer !== player) return
          clearBlobHandlers(state)
          player.stop()
          state.blobPlayer = null
          state.controller = null
          state.postBusy = false
          state.activePostText = ''
          pumpPost(state)
        }
        player.audio.onerror = () => failPostPlayback(state, text)
        let playback: Promise<void>
        try {
          playback = Promise.resolve(player.audio.play())
        } catch (playbackError) {
          handlePostPlayRejection(state, text, playbackError)
          return
        }
        playback.catch((playbackError) => handlePostPlayRejection(state, text, playbackError))
      } catch {
        failPostRequest(state, text, controller)
      }
    }).catch(() => failPostRequest(state, text, controller))
  }

  function failPostRequest(state: ResponseState, text: string, controller: AbortController) {
    if (!active(state) || state.controller !== controller) return
    state.controller = null
    state.postBusy = false
    state.activePostText = ''
    speakText(text)
    pumpPost(state)
  }

  function failPostPlayback(state: ResponseState, text: string) {
    if (!active(state) || state.mode !== 'post') return
    clearBlobHandlers(state)
    state.blobPlayer?.stop()
    state.blobPlayer = null
    state.controller = null
    state.postBusy = false
    state.awaitingRetry = false
    state.activePostText = ''
    speakText(text)
    pumpPost(state)
  }

  function handlePostPlayRejection(state: ResponseState, text: string, reason: unknown) {
    if (!active(state) || state.mode !== 'post') return
    if (isAutoplayRejection(reason)) {
      state.awaitingRetry = true
      error.value = '浏览器阻止了云端语音播放，请再次点击试听。'
      return
    }
    failPostPlayback(state, text)
  }

  function startStreamPlayback(state: ResponseState) {
    if (!active(state) || state.mode !== 'stream' || !state.player) return
    const attempt = ++state.playbackAttempt
    state.player.play().then(() => {
      if (!active(state) || state.playbackAttempt !== attempt) return
      state.streamAudible = true
      state.awaitingRetry = false
      error.value = ''
    }).catch((playbackError: unknown) => {
      if (!active(state) || state.playbackAttempt !== attempt) return
      if (isAutoplayRejection(playbackError)) {
        state.awaitingRetry = true
        error.value = '浏览器阻止了云端语音播放，请再次点击试听。'
        return
      }
      failStream(state, playbackError)
    })
  }

  function failStream(state: ResponseState, _reason: unknown, extraUnsent: string[] = []) {
    if (!active(state) || state.mode !== 'stream' || state.recovering) return
    state.recovering = true
    const client = state.client
    const recovered = client?.takePendingText() ?? []
    state.client = null
    client?.cancel()
    state.player?.stop()
    state.player = null
    state.awaitingRetry = false
    state.mode = 'post'
    const fallback = state.streamAudible ? [...recovered, ...extraUnsent] : [...state.allText]
    if (state.streamAudible && fallback.length === 0) {
      state.recovering = false
      error.value = '语音播报已中断，请重新生成回答后再试。'
      completeResponse(state)
      return
    }
    state.pendingPost = chunkPostText(fallback)
    state.postBusy = false
    state.recovering = false
    error.value = ''
    pumpPost(state)
  }

  function startCloudResponse(text: string, voiceId: string | undefined, preview: boolean) {
    const state: ResponseState = {
      id: ++generation,
      voiceId,
      preview,
      mode: canStream() ? 'stream' : 'post',
      inputFinished: false,
      finishSent: false,
      allText: [text],
      pendingPost: [],
      activePostText: '',
      postBusy: false,
      awaitingRetry: false,
      streamAudible: false,
      recovering: false,
      playbackAttempt: 0,
      client: null,
      player: null,
      blobPlayer: null,
      controller: null,
    }
    response = state
    if (state.mode === 'post') {
      state.pendingPost = [text]
      pumpPost(state)
      return state
    }
    try {
      state.player = createMp3MediaSourcePlayer(undefined, {
        onFirstAudio: () => startStreamPlayback(state),
        onEnded: () => {
          if (!active(state)) return
          state.player?.stop()
          completeResponse(state)
        },
        onError: (playerError) => failStream(state, playerError),
      })
      state.client = createChatTtsWebSocket({
        text,
        voiceId,
        onAudioChunk: (chunk) => { if (active(state) && state.mode === 'stream') state.player?.append(chunk) },
        onComplete: () => { if (active(state) && state.mode === 'stream') state.player?.end() },
        onError: (streamError) => failStream(state, streamError),
      })
      void state.client.start().catch((streamError) => {
        if (active(state) && !isAutoplayRejection(streamError)) failStream(state, streamError)
      })
    } catch (setupError) {
      failStream(state, setupError)
    }
    return state
  }

  function appendText(state: ResponseState, text: string) {
    state.allText.push(text)
    if (state.mode === 'post') {
      state.pendingPost.push(text)
      pumpPost(state)
      return
    }
    try {
      state.client?.sendText(text)
    } catch (streamError) {
      failStream(state, streamError, [text])
    }
  }

  function finishResponse(state: ResponseState) {
    if (!active(state) || state.inputFinished) return
    state.inputFinished = true
    if (state.mode === 'stream') {
      if (!state.finishSent) {
        state.finishSent = true
        state.client?.finish()
      }
    } else pumpPost(state)
  }

  function retryAudioPlayback() {
    const state = response
    if (!state?.awaitingRetry || !active(state)) return false
    const attempt = ++state.playbackAttempt
    let playback: Promise<void>
    try {
      if (state.mode === 'stream' && state.player) playback = state.player.play()
      else if (state.mode === 'post' && state.blobPlayer) playback = Promise.resolve(state.blobPlayer.audio.play())
      else return false
    } catch (reason) {
      if (state.playbackAttempt !== attempt) return true
      if (state.mode === 'stream') failStream(state, reason)
      else handlePostPlayRejection(state, state.activePostText, reason)
      return true
    }
    playback.then(() => {
      if (!active(state) || state.playbackAttempt !== attempt) return
      state.awaitingRetry = false
      if (state.mode === 'stream') state.streamAudible = true
      error.value = ''
    }).catch((reason: unknown) => {
      if (!active(state) || state.playbackAttempt !== attempt) return
      if (isAutoplayRejection(reason)) {
        error.value = '浏览器阻止了云端语音播放，请再次点击试听。'
      } else if (state.mode === 'stream') failStream(state, reason)
      else failPostPlayback(state, state.activePostText)
    })
    return true
  }

  function preview() {
    if (retryAudioPlayback()) return
    const option = selectedOption()
    if (cloudEnabled.value && option?.kind === 'cloud') {
      stop()
      error.value = ''
      primeAudioPlayback()
      const state = startCloudResponse('这是语音播报试听。', option.id, true)
      finishResponse(state)
      return
    }
    speakText('这是语音播报试听。')
  }
  function enqueue(text: string) {
    if (!enabled.value || !text.trim()) return
    const cleaned = speechText(text)
    if (!cleaned) return
    if (!capabilityLoaded) {
      if (!cloudEnabled.value) {
        preCapabilityText.push(cleaned)
        return
      }
      flushPreCapability()
    }
    if (!cloudEnabled.value || selectedOption()?.kind !== 'cloud') return
    if (response?.preview) stop()
    if (!response) {
      const option = selectedOption()
      error.value = ''
      startCloudResponse(cleaned, option?.kind === 'cloud' ? option.id : undefined, false)
      return
    }
    appendText(response, cleaned)
  }
  function finish() { if (response) finishResponse(response) }
  function speak(markdown: string) {
    if (!enabled.value) return
    if (!capabilityLoaded) capabilityLoaded = true
    preCapabilityText = []
    stop()
    speakText(speechText(markdown))
  }
  return { enabled, error, voices, selectedVoiceId, cloudEnabled, cloudActive, toggle, selectVoice, preview, speak, enqueue, finish, stop, refreshVoices }
}
