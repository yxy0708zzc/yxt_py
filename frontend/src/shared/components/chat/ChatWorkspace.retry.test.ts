// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ChatRequestError } from '../../api/chat'
import { useChatStore } from '../../stores/chat'
import ChatWorkspace from './ChatWorkspace.vue'

const askAgent = vi.fn()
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

beforeEach(async () => {
  setActivePinia(createPinia())
  localStorage.clear()
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: true, addListener: () => {}, removeListener: () => {} }),
  })
  HTMLDialogElement.prototype.close = vi.fn()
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
})

afterEach(() => {
  unmount()
  element.remove()
  vi.clearAllMocks()
})

it('offers retry for a failed reply and regenerates it with the original question and attachment', async () => {
  const store = useChatStore()
  const conversation = store.createConversation('对话交流', '分析附件')
  const user = store.addMessage(conversation.id, {
    role: 'user', content: '分析这个文件', mode: '对话交流', status: 'done', attachmentIds: ['attachment-1'],
  })
  const assistant = store.addMessage(conversation.id, {
    role: 'assistant', content: '服务暂时不可用，请稍后重试。', status: 'error',
  })
  await nextTick()
  const retry = [...element.querySelectorAll('button')].find((button) => button.textContent?.includes('重试回答'))
  expect(retry).toBeTruthy()
  askAgent.mockResolvedValue('文件分析完成')
  retry!.click()
  await vi.waitFor(() => expect(store.activeConversation?.messages.find((message) => message.id === assistant.id)?.content).toBe('文件分析完成'))
  expect(store.activeConversation?.messages).toHaveLength(2)
  expect(store.activeConversation?.messages[0]?.id).toBe(user.id)
  expect(askAgent).toHaveBeenCalledWith(expect.objectContaining({
    question: '分析这个文件', attachmentIds: ['attachment-1'], userMessageId: user.id, assistantMessageId: assistant.id,
  }))
})

it('does not offer a service retry for a safety refusal', async () => {
  const store = useChatStore()
  const conversation = store.createConversation('对话交流', '问题')
  store.addMessage(conversation.id, { role: 'user', content: '问题', status: 'done' })
  store.addMessage(conversation.id, {
    role: 'assistant', content: new ChatRequestError('safety', '审核拒绝').message, status: 'error',
  })
  await nextTick()
  expect([...element.querySelectorAll('button')].some((button) => button.textContent?.includes('重试回答'))).toBe(false)
})

