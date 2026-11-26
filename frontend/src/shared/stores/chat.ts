import { computed, ref, watch, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import type {
  ChatAttachment,
  ChatConversation,
  ChatMessage,
  ChatMode,
  ChatProject,
} from '../types/chat'
import {
  saveChatSnapshot,
  loadLocalChatSnapshot,
  saveChatSnapshotOnExit,
  archiveChatMessages,
  flushArchivedMessages,
} from '../api/chatHistory'
import { useAuthStore } from './auth'
import { getLocalUser, registerBeforeLogout } from '../api/localAuth'
import { randomId } from '../utils/randomId'

const STORAGE_KEY = 'yixintong_chat_state_v1'
const MAX_CONVERSATIONS = 30
const MAX_MESSAGES_PER_CONVERSATION = 120

interface PersistedChatState {
  activeConversationId: string | null
  conversations: ChatConversation[]
  projects: ChatProject[]
}

function createId(prefix: string) {
  return randomId(prefix)
}

function storageKey() {
  return `${STORAGE_KEY}:${getLocalUser()?.id || 'visitor'}`
}
function readPersistedState(key = storageKey()): PersistedChatState {
  if (typeof window === 'undefined')
    return { activeConversationId: null, conversations: [], projects: [] }

  try {
    const raw =
      window.localStorage.getItem(key) ||
      (getLocalUser()?.id === 'user-demo-001' ? window.localStorage.getItem(STORAGE_KEY) : null)
    if (!raw) return { activeConversationId: null, conversations: [], projects: [] }
    const parsed = JSON.parse(raw) as Partial<PersistedChatState>
    const conversations = Array.isArray(parsed.conversations)
      ? parsed.conversations
          .filter((item): item is ChatConversation =>
            Boolean(item?.id && item?.sessionId && Array.isArray(item.messages)),
          )
          .map((conversation) => ({
            ...conversation,
            // 旧数据没有 lastMessageAt：回落到最后一条消息时间，保证排序稳定
            lastMessageAt:
              conversation.lastMessageAt ??
              conversation.messages[conversation.messages.length - 1]?.createdAt ??
              conversation.createdAt,
            messages: conversation.messages.map((message) => {
              if (message.status !== 'sending' && message.status !== 'streaming') return message
              return {
                ...message,
                content: message.content || '上次生成已中断。',
                status: 'stopped' as const,
              }
            }),
          }))
      : []
    const activeConversationId = conversations.some(
      (item) => item.id === parsed.activeConversationId,
    )
      ? (parsed.activeConversationId ?? null)
      : null
    const projects = Array.isArray(parsed.projects)
      ? parsed.projects.filter((item): item is ChatProject => Boolean(item?.id && item?.name))
      : []
    return { activeConversationId, conversations, projects }
  } catch {
    return { activeConversationId: null, conversations: [], projects: [] }
  }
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
  let activeStorageKey = storageKey()
  const persisted = readPersistedState()
  const conversations = ref<ChatConversation[]>(persisted.conversations)
  const projects = ref<ChatProject[]>(persisted.projects)
  const activeConversationId = ref<string | null>(persisted.activeConversationId)
  let persistTimer: number | undefined
  let historySyncTimer: number | undefined
  let stateRevision = 0
  function currentSnapshot(): PersistedChatState {
    return {
      activeConversationId: activeConversationId.value,
      projects: projects.value,
      // 还没发过消息的占位对话不落库，刷新后不会留下空记录
      conversations: conversations.value
        .filter((item) => item.messages.length > 0)
        .slice(0, MAX_CONVERSATIONS)
        .map((item) => ({
          ...item,
          messages: item.messages.slice(-MAX_MESSAGES_PER_CONVERSATION),
        })),
    }
  }
  registerBeforeLogout(async () => {
    if (typeof window === 'undefined' || !auth.user) return
    window.clearTimeout(persistTimer)
    window.clearTimeout(historySyncTimer)
    const snapshot = currentSnapshot()
    for (const conversation of conversations.value) archiveChatMessages(conversation)
    try {
      localStorage.setItem(activeStorageKey, JSON.stringify(snapshot))
    } catch {
      /* Database persistence still works. */
    }
    await flushArchivedMessages()
    await saveChatSnapshot(snapshot)
  })
  if (typeof window !== 'undefined') {
    const onExit = () => {
      if (auth.user) saveChatSnapshotOnExit(currentSnapshot())
    }
    window.addEventListener('pagehide', onExit)
    onScopeDispose(() => {
      window.removeEventListener('pagehide', onExit)
      window.clearTimeout(persistTimer)
      window.clearTimeout(historySyncTimer)
    })
  }
  async function hydrateLocalHistory() {
    const owner = auth.user?.id
    const revision = stateRevision
    try {
      const state = await loadLocalChatSnapshot()
      if (!owner || auth.user?.id !== owner || stateRevision !== revision) return
      // Preserve records unique to this browser before adopting the server's
      // latest UI snapshot. This never restores deleted items to the UI list.
      for (const conversation of conversations.value) archiveChatMessages(conversation)
      if (!state) {
        // Migrate this owner's existing browser history on first use, even if
        // they only read it and do not send another message.
        if (conversations.value.length) {
          await saveChatSnapshot(currentSnapshot())
        }
        return
      }
      const latest = (items: ChatConversation[]) =>
        Math.max(0, ...items.map((item) => new Date(item.updatedAt).getTime() || 0))
      if (latest(state.conversations) < latest(conversations.value)) return
      if (state.projects?.length) projects.value = state.projects
      conversations.value = state.conversations.map((conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.status === 'sending' || message.status === 'streaming'
            ? {
                ...message,
                status: 'stopped' as const,
                content: message.content || '上次生成已中断。',
              }
            : message,
        ),
      }))
      activeConversationId.value = state.activeConversationId
    } catch {
      /* Browser history is still usable when the local service is restarting. */
    }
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

  function schedulePersist() {
    stateRevision++
    if (typeof window === 'undefined') return
    window.clearTimeout(persistTimer)
    persistTimer = window.setTimeout(() => {
      const state: PersistedChatState = {
        activeConversationId: activeConversationId.value,
        projects: projects.value,
        conversations: conversations.value
          .filter((item) => item.messages.length > 0)
          .slice(0, MAX_CONVERSATIONS)
          .map((item) => ({
            ...item,
            messages: item.messages.slice(-MAX_MESSAGES_PER_CONVERSATION),
          })),
      }
      try {
        window.localStorage.setItem(activeStorageKey, JSON.stringify(state))
      } catch {
        // Storage can be unavailable in private browsing or after reaching quota.
      }
      window.clearTimeout(historySyncTimer)
      historySyncTimer = window.setTimeout(() => {
        void saveChatSnapshot(state).catch(() => {
          // 本地记录仍可使用；远端适配层不可用时不打断正在进行的对话。
        })
      }, 800)
    }, 180)
  }

  watch([conversations, activeConversationId, projects], schedulePersist, { deep: true })
  watch(
    () => auth.user?.id,
    () => {
      if (typeof window !== 'undefined') {
        window.clearTimeout(persistTimer)
        window.clearTimeout(historySyncTimer)
      }
      activeStorageKey = storageKey()
      const state = readPersistedState(activeStorageKey)
      conversations.value = state.conversations
      projects.value = state.projects
      activeConversationId.value = state.activeConversationId
      stateRevision++
      void hydrateLocalHistory()
    },
  )
  void hydrateLocalHistory()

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
    }
    archiveChatMessages(conversation, [nextMessage])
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
      archiveChatMessages(conversation, [message])
    }
  }

  function renameConversation(id: string, title: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation || !title.trim()) return
    conversation.title = title.trim().slice(0, 60)
    conversation.updatedAt = new Date().toISOString()
  }

  function togglePinned(id: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation) return
    conversation.pinned = !conversation.pinned
    // 归档会话取消置顶，避免出现在置顶分组里
    if (conversation.pinned) conversation.archived = false
    conversation.updatedAt = new Date().toISOString()
  }

  function toggleArchived(id: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation) return
    conversation.archived = !conversation.archived
    if (conversation.archived) conversation.pinned = false
    conversation.updatedAt = new Date().toISOString()
  }

  // 撤回：从会话里移除指定消息，并把「已撤回」副本写回归档，
  // 使后端上下文不再包含这些内容（否则追问时模型仍能看到被撤回的话）。
  function removeMessages(id: string, messageIds: string[]) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (!conversation || !messageIds.length) return []
    const removed = conversation.messages.filter((message) => messageIds.includes(message.id))
    if (!removed.length) return []
    // 用新的 updatedAt 确保归档时不会被「比历史版本旧」的检查跳过
    const retractedAt = new Date().toISOString()
    archiveChatMessages(
      conversation,
      removed.map((message) => ({ ...message, retracted: true, updatedAt: retractedAt })),
    )
    conversation.messages = conversation.messages.filter(
      (message) => !messageIds.includes(message.id),
    )
    conversation.updatedAt = new Date().toISOString()
    return removed
  }

  function deleteConversation(id: string) {
    const conversation = conversations.value.find((item) => item.id === id)
    if (conversation) archiveChatMessages(conversation)
    conversations.value = conversations.value.filter((item) => item.id !== id)
    if (activeConversationId.value === id) activeConversationId.value = null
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
    return project
  }

  function renameProject(id: string, name: string) {
    const project = projects.value.find((item) => item.id === id)
    const title = name.trim().slice(0, 40)
    if (!project || !title) return
    project.name = title
  }

  /** 删除项目不会删除对话，只是把它们放回「未归类」。 */
  function deleteProject(id: string) {
    projects.value = projects.value.filter((item) => item.id !== id)
    for (const conversation of conversations.value) {
      if (conversation.projectId === id) conversation.projectId = null
    }
  }

  function setConversationProject(conversationId: string, projectId: string | null) {
    const conversation = conversations.value.find((item) => item.id === conversationId)
    if (!conversation) return
    conversation.projectId = projectId
    conversation.updatedAt = new Date().toISOString()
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
    togglePinned,
    toggleArchived,
    deleteConversation,
    discardEmptyConversations,
  }
})
