import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { localAuthRequest } from '../api/localAuth'

export interface WorkspaceMessage {
  id: string
  title: string
  body: string
  createdAt: string
  read: boolean
  attachments: { id: string; filename?: string; ext?: string; size?: number }[]
}

export interface SentMessage {
  id: string
  title: string
  body: string
  createdAt: string
  recipients: number
  attachments: { id: string; filename?: string; ext?: string; size?: number }[]
}

/** 消息在顶栏铃铛和消息页之间共享，保证「已读」状态与未读数同步。 */
export const useMessagesStore = defineStore('messages', () => {
  const items = ref<WorkspaceMessage[]>([])
  const sent = ref<SentMessage[]>([])
  const loading = ref(false)
  const error = ref('')

  const unread = computed(() => items.value.filter((item) => !item.read))
  const unreadCount = computed(() => unread.value.length)

  async function load() {
    loading.value = true
    try {
      const data = await localAuthRequest<{ messages: WorkspaceMessage[] }>('messages')
      items.value = data.messages
      error.value = ''
    } catch (e) {
      error.value = e instanceof Error ? e.message : '消息加载失败'
    } finally {
      loading.value = false
    }
  }

  async function loadSent() {
    try {
      const data = await localAuthRequest<{ messages: SentMessage[] }>('messages?box=sent')
      sent.value = data.messages
      error.value = ''
    } catch (e) {
      error.value = e instanceof Error ? e.message : '已发送列表加载失败'
    }
  }

  async function send(payload: {
    deptNames: string[]
    subject: string
    body: string
    attachmentIds?: string[]
  }) {
    const result = await localAuthRequest<{ total: number; departments: string[] }>(
      'messages/send',
      payload,
    )
    await loadSent()
    return result
  }

  async function markRead(ids: string[]) {
    if (!ids.length) return
    await localAuthRequest('messages/update', { action: 'read', ids })
    const picked = new Set(ids)
    items.value = items.value.map((item) =>
      picked.has(item.id) ? { ...item, read: true } : item,
    )
  }

  async function remove(ids: string[]) {
    if (!ids.length) return
    await localAuthRequest('messages/update', { action: 'delete', ids })
    const picked = new Set(ids)
    items.value = items.value.filter((item) => !picked.has(item.id))
  }

  return { items, sent, loading, error, unread, unreadCount, load, loadSent, send, markRead, remove }
})
