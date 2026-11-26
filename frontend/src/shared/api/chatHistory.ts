import type { ChatConversation, ChatMessage, ChatProject } from '../types/chat'
import { randomId } from '../utils/randomId'
import { getLocalUser, localAuthRequest } from './localAuth'
import { appBaseUrl, appPath } from '../utils/appPath'

export interface ChatHistorySnapshot {
  activeConversationId: string | null
  conversations: ChatConversation[]
  /** 项目（对话上层的文件夹），随快照一起存。 */
  projects?: ChatProject[]
}

// 站点内相对路径要带部署 base；完整 URL（http://...）交给 appBaseUrl 原样保留。
const base = appBaseUrl(
  ((import.meta.env.VITE_CHAT_HISTORY_API_BASE as string | undefined) ?? '').trim(),
).replace(/\/$/, '')
const CLIENT_KEY = 'yixintong_chat_client_v1'
interface PendingRecord {
  id: string
  conversation: Omit<ChatConversation, 'messages'>
  message: ChatMessage
}
const recordFallback = new Map<string, Record<string, PendingRecord>>()
const archiveRequests = new Map<string, Promise<void>>()
function readRecords(owner: string): Record<string, PendingRecord> {
  try {
    return (
      JSON.parse(localStorage.getItem(`yxt_pending_chat_records:${owner}`) || 'null') ||
      recordFallback.get(owner) ||
      {}
    )
  } catch {
    return recordFallback.get(owner) || {}
  }
}
function writeRecords(owner: string, records: Record<string, PendingRecord>) {
  recordFallback.set(owner, records)
  try {
    if (Object.keys(records).length)
      localStorage.setItem(`yxt_pending_chat_records:${owner}`, JSON.stringify(records))
    else localStorage.removeItem(`yxt_pending_chat_records:${owner}`)
  } catch {
    /* Keep the live request and in-memory queue when browser storage is full. */
  }
}
export function flushArchivedMessages(): Promise<void> {
  const owner = getLocalUser()?.id
  if (!owner) return Promise.resolve()
  const running = archiveRequests.get(owner)
  if (running) return running
  const request = (async () => {
    while (getLocalUser()?.id === owner) {
      const records: PendingRecord[] = []
      let bytes = 0
      for (const item of Object.values(readRecords(owner)).slice(0, 50)) {
        const size = new TextEncoder().encode(JSON.stringify(item)).byteLength
        if (records.length && bytes + size > 4 * 1024 * 1024) break
        records.push(item)
        bytes += size
      }
      if (!records.length) return
      await localAuthRequest('chat/archive', { ownerId: owner, records })
      const remaining = readRecords(owner)
      for (const item of records)
        if (remaining[item.message.id]?.id === item.id) delete remaining[item.message.id]
      writeRecords(owner, remaining)
    }
  })().finally(() => {
    archiveRequests.delete(owner)
  })
  archiveRequests.set(owner, request)
  return request
}
export function archiveChatMessages(
  conversation: ChatConversation,
  messages = conversation.messages,
) {
  const owner = getLocalUser()?.id
  if (!owner || !messages.length) return
  const records = readRecords(owner)
  const { messages: _messages, ...metadata } = conversation
  for (const message of messages)
    records[message.id] = {
      id: randomId('record'),
      conversation: { ...metadata },
      message: { ...message },
    }
  writeRecords(owner, records)
  void flushArchivedMessages()
    .then(() => {
      // Cover additions made while the previous request was finishing.
      if (getLocalUser()?.id === owner && Object.keys(readRecords(owner)).length)
        return flushArchivedMessages()
    })
    .catch(() => {
      /* Retry this owner's durable records on the next login. */
    })
}
interface PendingSnapshot {
  id: string
  ownerId: string
  snapshot: ChatHistorySnapshot
}
function pendingKey(owner: string) {
  return `yxt_pending_chat_snapshot:${owner}`
}
function pendingSnapshot(owner: string): PendingSnapshot | null {
  try {
    return JSON.parse(localStorage.getItem(pendingKey(owner)) || 'null') as PendingSnapshot | null
  } catch {
    return null
  }
}
async function sendPending(pending: PendingSnapshot) {
  await localAuthRequest('chat/snapshot', { ...pending.snapshot, ownerId: pending.ownerId })
  try {
    if (pendingSnapshot(pending.ownerId)?.id === pending.id)
      localStorage.removeItem(pendingKey(pending.ownerId))
  } catch {
    /* Browser storage is optional. */
  }
}

function clientId() {
  const key = `${CLIENT_KEY}:${getLocalUser()?.id || 'visitor'}`
  const stored = window.localStorage.getItem(key)
  if (stored) return stored
  const id = randomId('client')
  window.localStorage.setItem(key, id)
  return id
}

export async function saveChatSnapshot(snapshot: ChatHistorySnapshot) {
  const owner = getLocalUser()?.id
  if (typeof window !== 'undefined' && owner) {
    const pending = { id: randomId('snapshot'), ownerId: owner, snapshot }
    try {
      localStorage.setItem(pendingKey(owner), JSON.stringify(pending))
    } catch {
      /* The live request still persists records when browser storage is full. */
    }
    await sendPending(pending)
  }
  if (!base || typeof window === 'undefined') return
  const response = await fetch(`${base}/snapshot`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Chat-Client-Id': clientId(),
    },
    body: JSON.stringify(snapshot),
    credentials: 'same-origin',
  })
  if (!response.ok) throw new Error(`对话记录同步失败（${response.status}）`)
}
export async function loadLocalChatSnapshot() {
  if (typeof window === 'undefined' || !getLocalUser()) return null
  const owner = getLocalUser()!.id
  try {
    await flushArchivedMessages()
  } catch {
    /* Preserve independently queued messages for the next retry. */
  }
  const pending = pendingSnapshot(owner)
  if (pending) {
    try {
      await sendPending(pending)
    } catch {
      /* Retry after this account is authenticated again. */
    }
  }
  return (await localAuthRequest<{ snapshot: ChatHistorySnapshot | null }>('chat/snapshot'))
    .snapshot
}
export function saveChatSnapshotOnExit(snapshot: ChatHistorySnapshot) {
  const owner = getLocalUser()?.id
  if (!owner) return
  for (const conversation of snapshot.conversations) archiveChatMessages(conversation)
  const records = Object.values(readRecords(owner))
  if (records.length)
    navigator.sendBeacon(
      appPath('/api/local-auth/chat/archive'),
      new Blob([JSON.stringify({ ownerId: owner, records: records.slice(0, 120) })], {
        type: 'application/json',
      }),
    )
  const pending = { id: randomId('snapshot'), ownerId: owner, snapshot }
  try {
    localStorage.setItem(pendingKey(owner), JSON.stringify(pending))
  } catch {
    /* No credential or cross-account fallback. */
  }
  navigator.sendBeacon(
    appPath('/api/local-auth/chat/snapshot'),
    new Blob([JSON.stringify({ ...snapshot, ownerId: owner })], { type: 'application/json' }),
  )
}
