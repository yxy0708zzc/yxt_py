import { computed, ref, watch, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import type {
  ChatAttachment,
  ChatConversation,
  ChatMessage,
  ChatMode,
  ChatProject,
  ChatQuestion,
  ChatQuestionCard,
  ChatToolCall,
} from '../types/chat'
import {
  createProjectRemote,
  deleteConversationRemote,
  deleteMessageRemote,
  deleteProjectRemote,
  fetchChatHistory,
  patchConversationRemote,
  renameProjectRemote,
} from '../api/chatHistory'
import { useAuthStore } from './auth'
import { registerBeforeLogout } from '../api/localAuth'
import { randomId } from '../utils/randomId'

function createId(prefix: string) {
  return randomId(prefix)
}

/** 历史数据里 questions 可能存成了问题数组，统一补成卡片结构。 */
function normalizeQuestions(value: unknown): ChatQuestionCard | undefined {
  if (Array.isArray(value)) {
    const list = value as ChatQuestion[]
    return list.length ? { id: 'ask-legacy', intro: '', questions: list } : undefined
  }
  if (value && typeof value === 'object') {
    const card = value as ChatQuestionCard
    if (Array.isArray(card.questions) && card.questions.length) {
      return { id: card.id || 'ask-legacy', intro: card.intro || '', questions: card.questions }
    }
  }
  return undefined
}

function normalizeRemoteMessage(message: ChatMessage): ChatMessage {
  const questions = normalizeQuestions((message as { questions?: unknown }).questions)
  const tools = normalizeRemoteTools((message as { tools?: unknown }).tools)
  const normalized: ChatMessage = { ...message }
  if (questions) normalized.questions = questions
  else delete normalized.questions
  if (tools) normalized.tools = tools
  else delete normalized.tools
  if (message.status === 'sending' || message.status === 'streaming') {
    normalized.status = 'stopped'
    normalized.content = message.content || '上次生成已中断。'
  }
  return normalized
}

/**
 * 历史里的工具调用可能存成了成对的 start/done（早期版本），归一化成一个框：
 * done 回填到同名且仍在进行的调用上，残余的 start 按已结束处理（历史消息不会再闪）。
 */
export function normalizeRemoteTools(value: unknown): ChatToolCall[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined
  const list: ChatToolCall[] = []
  for (const raw of value as ChatToolCall[]) {
    const tool: ChatToolCall = { ...raw }
    if (tool.status === 'done') {
      // 数组里是同一批对象引用，改到就等价于改 list 里的那一条
      const target = [...list]
        .reverse()
        .find((item) => item.name === tool.name && item.status === 'start')
      if (target) {
        target.status = 'done'
        if (tool.summary) target.summary = tool.summary
        continue
      }
    }
    list.push(tool)
  }
  // 历史消息不可能还在跑：剩下的 start 一律按已结束渲染（不再闪烁）
  return list.map((item) => (item.status === 'start' ? { ...item, status: 'done' } : item))
}

/** 后端返回的会话是裸 JSON，补齐前端渲染需要的字段。 */
function normalizeRemoteConversation(item: Record<string, unknown>): ChatConversation | null {
  const id = String(item.id || '').trim()
  const sessionId = String(item.sessionId || '').trim()
  if (!id || !sessionId) return null
  const messages = Array.isArray(item.messages) ? (item.messages as ChatMessage[]) : []
  const createdAt = String(
    item.createdAt || messages[0]?.createdAt || item.updatedAt || new Date().toISOString(),
  )
  return {
    id,
    sessionId,
    title: String(item.title || '新对话').slice(0, 60),
    mode: (item.mode as ChatMode) || '对话交流',
    pinned: Boolean(item.pinned),
    archived: Boolean(item.archived),
    projectId: item.projectId ? String(item.projectId) : null,
    createdAt,
    updatedAt: String(item.updatedAt || createdAt),
    lastMessageAt: String(
      item.lastMessageAt || messages[messages.length - 1]?.createdAt || createdAt,
    ),
    messages: messages.map((message) =>
      normalizeRemoteMessage(
        message.status === 'sending' || message.status === 'streaming'
          ? {
              ...message,
              status: 'stopped' as const,
              content: message.content || '上次生成已中断。',
            }
          : message,
      ),
    ),
    attachments: [],
  }
}

function normalizeRemoteProject(item: Record<string, unknown>): ChatProject | null {
  const id = String(item.id || '').trim()
  const name = String(item.name || '').trim()
  if (!id || !name) return null
  return { id, name: name.slice(0, 40), createdAt: String(item.createdAt || new Date().toISOString()) }
}

// 侧栏排序依据：最后一条消息的时间；缺字段时逐级回落
function lastActivityAt(conversation: ChatConversation) {
  const stamp =
    conversation.lastMessageAt ||
    conversation.messages[conversation.messages.length - 1]?.createdAt ||
    conversation.updatedAt ||
    conversation.createdAt
  const value = new Date(stamp).getTime()
  return Number.isNaN(value) ? 0 : value
}

export const useChatStore = defineStore('chat', () => {
  const auth = useAuthStore()
  const conversations = ref<ChatConversation[]>([])
  const projects = ref<ChatProject[]>([])
  const activeConversationId = ref<string | null>(null)
  // 元数据（标题/置顶/归档/项目/模式）按会话防抖回写，避免流式更新时反复打接口
  const metaTimers = new Map<string, number>()
  let hydrateRevision = 0

  function syncConversationMeta(conversation: ChatConversation) {
    if (typeof window === 'undefined') return
    const running = metaTimers.get(conversation.id)
    if (running) window.clearTimeout(running)
    metaTimers.set(
      conversation.id,
      window.setTimeout(() => {
        metaTimers.delete(conversation.id)
        void patchConversationRemote(conversation.id, {
          title: conversation.title,
          pinned: conversation.pinned,
          archived: conversation.archived,
          projectId: conversation.projectId,
          mode: conversation.mode,
        }).catch(() => {
          /* 服务重启中不打断当前对话，下一次操作会重试 */
        })
      }, 400),
    )
  }

  // 登录后/切换账号时从服务端拉取历史；对话不再存浏览器本地。
  async function hydrateFromServer() {
    if (!auth.user) {
      conversations.value = []
      projects.value = []
      activeConversationId.value = null
      return
    }
    const revision = ++hydrateRevision
    try {
      const state = await fetchChatHistory()
      if (revision !== hydrateRevision) return
      const loaded = state.conversations
        .map((item) => normalizeRemoteConversation(item))
        .filter((item): item is ChatConversation => Boolean(item))
      projects.value = state.projects
        .map((item) => normalizeRemoteProject(item))
        .filter((item): item is ChatProject => Boolean(item))
      // 本地还没落库的新会话/正在生成的会话要保留，别被服务端结果覆盖掉
      const inFlight = conversations.value.filter(
        (item) =>
          item.messages.length === 0 ||
          item.messages.some(
            (message) => message.status === 'sending' || message.status === 'streaming',
          ),
      )
      const merged = [
        ...inFlight.filter((item) => !loaded.some((other) => other.id === item.id)),
        ...loaded,
      ]
      conversations.value = merged
      if (!merged.some((item) => item.id === activeConversationId.value)) {
        activeConversationId.value = merged[0]?.id ?? null
      }
    } catch {
      /* 服务不可用时保留内存里的状态 */
    }
  }

  registerBeforeLogout(async () => {
    for (const timer of metaTimers.values()) window.clearTimeout(timer)
    metaTimers.clear()
  })
  if (typeof window !== 'undefined') {
    onScopeDispose(() => {
      for (const timer of metaTimers.values()) window.clearTimeout(timer)
      metaTimers.clear()
    })
  }

  const activeConversation = computed(
    () => conversations.value.find((item) => item.id === activeConversationId.value) ?? null,
  )

  const orderedConversations = computed(() =>
    [...conversations.value].sort((left, right) => {
      if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
      // 只按「最近一次交流」排序：打开、改名、切模式、归档都不改变顺序
      return lastActivityAt(right) - lastActivityAt(left)
    }),
  )

  watch(
    () => auth.user?.id,
    () => {
      void hydrateFromServer()
    },
  )
  void hydrateFromServer()

  function createConversation(mode: ChatMode, firstQuestion: string, projectId: string | null = null) {
    const now = new Date().toISOString()
    const conversation: ChatConversation = {
      id: createId('conversation'),
      sessionId: createId('session'),
      title: firstQuestion.slice(0, 32),
      mode,
      pinned: false,
      archived: false,
      projectId,
      createdAt: now,
      updatedAt: now,
      lastMessageAt: now,
      messages: [],
      attachments: [],
    }
    conversations.value.unshift(conversation)
    activeConversationId.value = conversation.id
    return conversation
  }

  function setAttachments(id: string, attachments: ChatAttachment[]) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation) return
    conversation.attachments = attachments
    conversation.updatedAt = new Date().toISOString()
  }

  function setActiveConversation(id: string | null) {
    activeConversationId.value = id
  }

  function setConversationMode(id: string, mode: ChatMode) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation) return
    conversation.mode = mode
    conversation.updatedAt = new Date().toISOString()
    syncConversationMeta(conversation)
  }

  function addMessage(id: string, message: Omit<ChatMessage, 'id' | 'createdAt'>) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation) throw new Error('对话不存在')
    const nextMessage: ChatMessage = {
      ...message,
      id: createId('message'),
      createdAt: new Date().toISOString(),
    }
    conversation.messages.push(nextMessage)
    conversation.updatedAt = nextMessage.createdAt
    conversation.lastMessageAt = nextMessage.createdAt
    // 占位对话（标题还是「新对话」）在第一句提问后按内容命名
    if (conversation.title === '新对话' && nextMessage.role === 'user') {
      const text = (nextMessage.content || '').replace(/\s+/g, ' ').trim()
      if (text) conversation.title = text.slice(0, 32)
      syncConversationMeta(conversation)
    }
    return nextMessage
  }

  function updateMessage(conversationId: string, messageId: string, patch: Partial<ChatMessage>) {
    const conversation = conversations.value.find((item) => item.id === conversationId)
    const message = conversation?.messages.find((item) => item.id === messageId)
    if (!conversation || !message) return
    Object.assign(message, patch)
    conversation.updatedAt = new Date().toISOString()
    message.updatedAt = conversation.updatedAt
    if (message.status !== 'sending' && message.status !== 'streaming') {
      // 一轮结束才算一次「交流」，侧栏顺序此时才更新
      conversation.lastMessageAt = conversation.updatedAt
    }
  }

  function renameConversation(id: string, title: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation || !title.trim()) return
    conversation.title = title.trim().slice(0, 60)
    conversation.updatedAt = new Date().toISOString()
    syncConversationMeta(conversation)
  }

  /** 后端已保存的模型起名：只更新本地显示，不再回写服务端。 */
  function applyServerTitle(id: string, title: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation) return
    const value = title.trim().slice(0, 60)
    if (!value) return
    conversation.title = value
  }

  function togglePinned(id: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation) return
    conversation.pinned = !conversation.pinned
    // 归档会话取消置顶，避免出现在置顶分组里
    if (conversation.pinned) conversation.archived = false
    conversation.updatedAt = new Date().toISOString()
    syncConversationMeta(conversation)
  }

  function toggleArchived(id: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation) return
    conversation.archived = !conversation.archived
    if (conversation.archived) conversation.pinned = false
    conversation.updatedAt = new Date().toISOString()
    syncConversationMeta(conversation)
  }

  // 撤回：消息从界面移除，并在服务端软删除，使模型上下文不再包含这些内容
  function removeMessages(id: string, messageIds: string[]) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation || !messageIds.length) return []
    const removed = conversation.messages.filter((message) => messageIds.includes(message.id))
    if (!removed.length) return []
    for (const message of removed) {
      void deleteMessageRemote(message.id).catch(() => {
        /* 服务重启中：本地先移除，下次同步会以服务端为准 */
      })
    }
    conversation.messages = conversation.messages.filter(
      (message) => !messageIds.includes(message.id),
    )
    conversation.updatedAt = new Date().toISOString()
    return removed
  }

  // 删除会话：界面移除，服务端软删除（库里留底、后台可查）
  function deleteConversation(id: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (conversation) {
      const timer = metaTimers.get(id)
      if (timer) window.clearTimeout(timer)
      metaTimers.delete(id)
    }
    conversations.value = conversations.value.filter((item) => item.id !== id)
    if (activeConversationId.value === id) activeConversationId.value = null
    void deleteConversationRemote(id).catch(() => {
      /* 还没落库的空会话：服务端返回 404，忽略即可 */
    })
  }

  /** 去掉还没发过消息的占位对话（切走、重新新建时调用，不写库）。 */
  function discardEmptyConversations() {
    const empties = conversations.value.filter((item) => item.messages.length === 0)
    if (!empties.length) return
    const emptyIds = new Set(empties.map((item) => item.id))
    conversations.value = conversations.value.filter((item) => !emptyIds.has(item.id))
    if (activeConversationId.value && emptyIds.has(activeConversationId.value)) {
      activeConversationId.value = null
    }
  }

  // ---- 项目（对话上层的文件夹）----

  function createProject(name: string): ChatProject | null {
    const title = name.trim().slice(0, 40)
    if (!title) return null
    const project: ChatProject = {
      id: createId('project'),
      name: title,
      createdAt: new Date().toISOString(),
    }
    projects.value.unshift(project)
    void createProjectRemote(project.id, project.name).catch(() => {
      /* 服务重启中：本地先保留 */
    })
    return project
  }

  function renameProject(id: string, name: string) {
    const project = projects.value.find((item) => item.id === id)
    const title = name.trim().slice(0, 40)
    if (!project || !title) return
    project.name = title
    void renameProjectRemote(id, title).catch(() => {})
  }

  /** 删除项目不会删除对话，只是把它们放回「未归类」。 */
  function deleteProject(id: string) {
    projects.value = projects.value.filter((item) => item.id !== id)
    for (const conversation of conversations.value) {
      if (conversation.projectId === id) {
        conversation.projectId = null
        syncConversationMeta(conversation)
      }
    }
    void deleteProjectRemote(id).catch(() => {})
  }

  function setConversationProject(conversationId: string, projectId: string | null) {
    const conversation = conversations.value.find((item) => item.id === conversationId)
    if (!conversation) return
    conversation.projectId = projectId
    conversation.updatedAt = new Date().toISOString()
    syncConversationMeta(conversation)
  }

  return {
    conversations,
    projects,
    activeConversationId,
    activeConversation,
    orderedConversations,
    createConversation,
    createProject,
    renameProject,
    deleteProject,
    setConversationProject,
    setAttachments,
    setActiveConversation,
    setConversationMode,
    addMessage,
    updateMessage,
    removeMessages,
    renameConversation,
    applyServerTitle,
    togglePinned,
    toggleArchived,
    deleteConversation,
    discardEmptyConversations,
  }
})
