import { ref } from 'vue'

export interface SpeechTtsCapability {
  enabled: boolean
  voiceId?: string
  voiceLabel?: string
  streaming?: {
    enabled: boolean
    format?: 'audio/mpeg'
    window?: number
    protocol?: 'start-text-finish-cancel-v1'
  }
}
export interface SpeechCapability { tts: SpeechTtsCapability; asr: { enabled: boolean; reason?: string } }
const capability = ref<SpeechCapability>({ tts: { enabled: false }, asr: { enabled: false, reason: 'not_configured' } })
let loaded = false
export async function loadSpeechCapability(): Promise<SpeechCapability> {
  if (loaded) return capability.value
  try {
    const response = await fetch('/api/v1/chat/tts/capability', { credentials: 'include' })
    if (response.ok) {
      const payload = await response.json()
      if (payload?.data?.tts && payload?.data?.asr) capability.value = payload.data
    }
  } catch {}
  loaded = true
  return capability.value
}
export function speechCapability() { return capability }
