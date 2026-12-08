import { localAuthRequest } from './localAuth'

// 对话历史只走服务端（跨设备为准）。
// 早期「浏览器快照 + 归档队列」方案已废弃删除：快照接口从未在后端实现，
// 且对话改为服务端存储后不再需要本地副本。

// 删除是软删除——界面不再显示、不再参与模型上下文，库里记录保留。

export interface RemoteChatState {
  conversations: Array<Record<string, unknown>>
  projects: Array<Record<string, unknown>>
}

export async function fetchChatHistory(): Promise<RemoteChatState> {
  const result = await localAuthRequest<RemoteChatState>('chat/conversations')
  return {
    conversations: Array.isArray(result?.conversations) ? result.conversations : [],
    projects: Array.isArray(result?.projects) ? result.projects : [],
  }
}

export async function patchConversationRemote(
  conversationId: string,
  patch: Partial<Record<'title' | 'pinned' | 'archived' | 'projectId' | 'mode', unknown>>,
): Promise<void> {
  await localAuthRequest(`chat/conversations/${encodeURIComponent(conversationId)}`, patch, {
    method: 'PATCH',
  })
}

export async function deleteConversationRemote(conversationId: string): Promise<void> {
  await localAuthRequest(`chat/conversations/${encodeURIComponent(conversationId)}`, undefined, {
    method: 'DELETE',
  })
}

export async function deleteMessageRemote(messageId: string): Promise<void> {
  await localAuthRequest(`chat/messages/${encodeURIComponent(messageId)}`, undefined, {
    method: 'DELETE',
  })
}

export async function createProjectRemote(id: string, name: string): Promise<void> {
  await localAuthRequest('chat/projects', { id, name })
}

export async function renameProjectRemote(id: string, name: string): Promise<void> {
  await localAuthRequest(`chat/projects/${encodeURIComponent(id)}`, { name }, { method: 'PATCH' })
}

export async function deleteProjectRemote(id: string): Promise<void> {
  await localAuthRequest(`chat/projects/${encodeURIComponent(id)}`, undefined, {
    method: 'DELETE',
  })
}

/** 用首轮问答让模型起名（后端异步、不覆盖用户改名）。 */
export async function generateConversationTitle(conversationId: string): Promise<string | null> {
  const result = await localAuthRequest<{ title?: string | null }>(
    `chat/conversations/${encodeURIComponent(conversationId)}/title`,
    {},
    { method: 'POST' },
  )
  return result?.title ?? null
}
