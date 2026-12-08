// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useChatStore } from '../../stores/chat'
import { ChatRequestError } from '../../api/chat'
import ChatWorkspace from './ChatWorkspace.vue'

const askAgent = vi.fn()
const speak = vi.fn()
const cancel = vi.fn()
vi.mock('../../api/chat', async (load) => ({
  ...(await load<typeof import('../../api/chat')>()),
  askAgent: (...args: unknown[]) => askAgent(...args),
}))
vi.mock('../../api/chatHistory', () => ({
  fetchChatHistory: vi.fn().mockResolvedValue({ conversations: [], projects: [] }),
  patchConversationRemote: vi.fn().mockResolvedValue(undefined),
  deleteConversationRemote: vi.fn().mockResolvedValue(undefined),
  deleteMessageRemote: vi.fn().mockResolvedValue(undefined),
  createProjectRemote: vi.fn(),
  renameProjectRemote: vi.fn(),
  deleteProjectRemote: vi.fn(),
  generateConversationTitle: vi.fn().mockResolvedValue(null),
}))

let element: HTMLElement
let unmount: () => void
let store: ReturnType<typeof useChatStore>
beforeEach(async () => {
  localStorage.clear()
  askAgent.mockReset()
  speak.mockReset()
  cancel.mockReset()
  vi.stubGlobal('speechSynthesis', { speak, cancel, getVoices: () => [] })
  vi.stubGlobal('SpeechSynthesisUtterance', class {
    lang = ''
    text: string
    constructor(text: string) { this.text = text }
  })
  HTMLDialogElement.prototype.close = vi.fn()
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: true, addListener: () => {}, removeListener: () => {} }),
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/chat', component: ChatWorkspace }] })
  await router.push('/chat')
  await router.isReady()
  element = document.createElement('div')
  document.body.append(element)
  const pinia = createPinia()
  const app = createApp(ChatWorkspace)
  app.use(pinia)
  app.use(router)
  app.mount(element)
  store = useChatStore(pinia)
  unmount = () => app.unmount()
})
afterEach(() => {
  unmount()
  element.remove()
  vi.unstubAllGlobals()
})

it('opens voice settings from the solid downward triangle beside speaker control', async () => {
  const button = element.querySelector<HTMLButtonElement>('[aria-label="选择播报人声"]')!
  expect(button.querySelector('.speech-voice-settings-triangle')).toBeTruthy()
  expect(button.textContent?.trim()).toBe('')
  button.click()
  await nextTick()
  expect(document.querySelector('[role="dialog"][aria-label="播报人声设置"]')).toBeTruthy()
})
it('offers a voice menu with a saved voice selection and a preview button', async () => {
  const voice = { lang: 'zh-CN', name: '中文人声', voiceURI: 'voice-a', default: false, localService: true }
  vi.stubGlobal('speechSynthesis', { speak, cancel, getVoices: () => [voice] })
  unmount()
  element.remove()
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/chat', component: ChatWorkspace }] })
  await router.push('/chat')
  await router.isReady()
  element = document.createElement('div')
  document.body.append(element)
  const app = createApp(ChatWorkspace)
  app.use(createPinia())
  app.use(router)
  app.mount(element)
  unmount = () => app.unmount()
  element.querySelector<HTMLButtonElement>('[aria-label="选择播报人声"]')!.click()
  await nextTick()
  // 自定义可滚动下拉：先展开列表，再点选项
  document.querySelector<HTMLButtonElement>('.voice-select__trigger')!.click()
  await nextTick()
  const options = [...document.querySelectorAll<HTMLButtonElement>('.voice-select__list button')]
  expect(options.map((option) => option.textContent?.trim())).toContain('中文人声（zh-CN）')
  options.find((option) => option.textContent?.trim() === '中文人声（zh-CN）')!.click()
  await nextTick()
  expect(document.querySelector('.voice-select__list')).toBeNull()
  expect(localStorage.getItem('yixintong_speech_voice')).toBe('zh-CN|中文人声')
  const preview = [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === '试听')!
  preview.click()
  expect(speak).toHaveBeenCalledOnce()
  expect(speak.mock.calls[0][0].voice).toMatchObject({ name: '中文人声' })
  expect(document.querySelector('[role="dialog"][aria-label="播报人声设置"]')).toBeTruthy()
  document.querySelector<HTMLButtonElement>('[aria-label="确定播报人声"]')!.click()
  await nextTick()
  expect(document.querySelector('[role="dialog"][aria-label="播报人声设置"]')).toBeNull()
  expect(localStorage.getItem('yixintong_speech_voice')).toBe('zh-CN|中文人声')
})

it('closes the voice dialog with Escape and by clicking outside', async () => {
  const button = element.querySelector<HTMLButtonElement>('[aria-label="选择播报人声"]')!
  button.click()
  await nextTick()
  expect(document.querySelector('[role="dialog"][aria-label="播报人声设置"]')).toBeTruthy()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await nextTick()
  expect(document.querySelector('[role="dialog"][aria-label="播报人声设置"]')).toBeNull()
  button.click()
  await nextTick()
  document.querySelector<HTMLElement>('.speech-voice-backdrop')!.click()
  await nextTick()
  expect(document.querySelector('[role="dialog"][aria-label="播报人声设置"]')).toBeNull()
})

it('keeps reply speech off by default, then reads only a fully completed response when enabled', async () => {
  expect(element.querySelector<HTMLButtonElement>('[aria-label="开启语音播报"]')).toBeTruthy()
  element.querySelector<HTMLButtonElement>('[aria-label="开启语音播报"]')!.click()
  await nextTick()
  expect(element.querySelector<HTMLButtonElement>('[aria-label="关闭语音播报"]')).toBeTruthy()
  let finish!: (value: string) => void
  askAgent.mockImplementation(({ onUpdate }) => {
    onUpdate('部分回复')
    return new Promise<string>((resolve) => { finish = resolve })
  })
  const conversation = store.createConversation('对话交流', '问候')
  store.addMessage(conversation.id, { role: 'user', content: '你好', status: 'done' })
  const assistant = store.addMessage(conversation.id, { role: 'assistant', content: '旧回复', status: 'stopped' })
  await nextTick()
  element.querySelector<HTMLButtonElement>('.retry-button')!.click()
  expect(speak).not.toHaveBeenCalled()
  finish('**完整回复**')
  await vi.waitFor(() => expect(speak).toHaveBeenCalledOnce())
  expect(speak.mock.calls[0][0].text).toBe('完整回复')
  expect(store.activeConversation?.messages.find((message) => message.id === assistant.id)?.status).toBe('done')
})

it('does not read a response when generation is stopped before completion', async () => {
  element.querySelector<HTMLButtonElement>('[aria-label="开启语音播报"]')!.click()
  const conversation = store.createConversation('对话交流', '问候')
  store.addMessage(conversation.id, { role: 'user', content: '你好', status: 'done' })
  const assistant = store.addMessage(conversation.id, { role: 'assistant', content: '旧回复', status: 'stopped' })
  await nextTick()
  let finish!: (value: string) => void
  askAgent.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve }))
  element.querySelector<HTMLButtonElement>('.retry-button')!.click()
  await nextTick()
  const stop = [...element.querySelectorAll('button')].find((button) => button.textContent?.includes('停止'))
  stop!.click()
  finish('停止后的回复')
  await vi.waitFor(() => expect(store.activeConversation?.messages.find((message) => message.id === assistant.id)?.status).toBe('stopped'))
  expect(speak).not.toHaveBeenCalled()
})

it('stops active speech when generation is cancelled through the error path', async () => {
  element.querySelector<HTMLButtonElement>('[aria-label="开启语音播报"]')!.click()
  const conversation = store.createConversation('对话交流', '问候')
  store.addMessage(conversation.id, { role: 'user', content: '你好', status: 'done' })
  const assistant = store.addMessage(conversation.id, { role: 'assistant', content: '旧回复', status: 'stopped' })
  await nextTick()
  askAgent.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise<string>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new ChatRequestError('cancelled', '已取消')), { once: true })
  }))
  element.querySelector<HTMLButtonElement>('.retry-button')!.click()
  await nextTick()
  const stop = [...element.querySelectorAll('button')].find((button) => button.textContent?.includes('停止'))!
  stop.click()
  await vi.waitFor(() => expect(store.activeConversation?.messages.find((message) => message.id === assistant.id)?.status).toBe('stopped'))
  expect(cancel).toHaveBeenCalled()
  expect(speak).not.toHaveBeenCalled()
})

it('stops speaking when disabled or changing conversations', async () => {
  element.querySelector<HTMLButtonElement>('[aria-label="开启语音播报"]')!.click()
  const conversation = store.createConversation('对话交流', '问候')
  store.addMessage(conversation.id, { role: 'user', content: '你好', status: 'done' })
  store.addMessage(conversation.id, { role: 'assistant', content: '旧回复', status: 'stopped' })
  await nextTick()
  askAgent.mockResolvedValueOnce('正常回复')
  element.querySelector<HTMLButtonElement>('.retry-button')!.click()
  await vi.waitFor(() => expect(speak).toHaveBeenCalledOnce())
  element.querySelector<HTMLButtonElement>('[aria-label="关闭语音播报"]')!.click()
  expect(cancel).toHaveBeenCalled()
  const calls = cancel.mock.calls.length
  store.setActiveConversation(null)
  await nextTick()
  expect(cancel.mock.calls.length).toBeGreaterThan(calls)
})

