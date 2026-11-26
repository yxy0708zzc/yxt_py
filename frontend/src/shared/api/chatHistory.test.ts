import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { archiveChatMessages, flushArchivedMessages } from './chatHistory'
import { localAuthRequest, setLocalUser } from './localAuth'
import { useAuthStore } from '../stores/auth'
import { useChatStore } from '../stores/chat'
import type { ChatConversation } from '../types/chat'

vi.mock('./localAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./localAuth')>()),
  localAuthRequest: vi.fn(),
}))

describe('account-scoped durable message archives', () => {
  let values: Map<string, string>
  beforeEach(() => {
    values = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) || null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    setActivePinia(createPinia())
    vi.mocked(localAuthRequest).mockReset()
    vi.mocked(localAuthRequest).mockResolvedValue({ snapshot: null })
  })
  afterEach(() => {
    setLocalUser(null)
    vi.unstubAllGlobals()
  })

  it('keeps both sides queued through a password reset and never sends them as another account', async () => {
    const owner = { id: 'archive-password-owner', username: 'Owner', role: 'user' as const }
    setLocalUser(owner)
    const conversation: ChatConversation = {
      id: 'old-dialog',
      sessionId: 'session',
      title: 'Owner dialog',
      mode: '对话交流',
      pinned: false,
      createdAt: '2026-09-12T01:00:00Z',
      updatedAt: '2026-09-12T01:00:02Z',
      messages: [
        {
          id: 'question',
          role: 'user',
          content: 'Entire question',
          status: 'done',
          createdAt: '2026-09-12T01:00:00Z',
        },
        {
          id: 'answer',
          role: 'assistant',
          content: 'Entire answer',
          status: 'done',
          createdAt: '2026-09-12T01:00:01Z',
        },
      ],
    }
    vi.mocked(localAuthRequest).mockRejectedValueOnce(new Error('Session invalidated by reset'))
    archiveChatMessages(conversation)
    await expect(flushArchivedMessages()).rejects.toThrow('Session invalidated')
    conversation.messages = [] // Removing the UI list must not remove archived messages.
    expect(
      Object.values(JSON.parse(values.get('yxt_pending_chat_records:archive-password-owner')!)),
    ).toHaveLength(2)
    setLocalUser({ id: 'archive-other', username: 'Other', role: 'user' })
    const calls = vi.mocked(localAuthRequest).mock.calls.length
    await flushArchivedMessages()
    expect(vi.mocked(localAuthRequest).mock.calls).toHaveLength(calls)
    setLocalUser(owner) // Same stable account ID, authenticated with the reset password.
    await flushArchivedMessages()
    const request = vi.mocked(localAuthRequest).mock.calls.at(-1)![1] as {
      ownerId: string
      records: { message: { content: string } }[]
    }
    expect(request.ownerId).toBe(owner.id)
    expect(request.records.map((item) => item.message.content)).toEqual([
      'Entire question',
      'Entire answer',
    ])
    expect(values.has('yxt_pending_chat_records:archive-password-owner')).toBe(false)
  })

  it('archives a completed reply even when its conversation is deleted immediately', async () => {
    const owner = { id: 'archive-fast-delete', username: 'Owner', role: 'user' as const }
    setLocalUser(owner)
    useAuthStore().user = owner
    const store = useChatStore()
    const conversation = store.createConversation('对话交流', 'A question')
    const question = store.addMessage(conversation.id, {
      role: 'user',
      content: 'A question',
      status: 'done',
    })
    const answer = store.addMessage(conversation.id, {
      role: 'assistant',
      content: '',
      status: 'streaming',
    })
    store.updateMessage(conversation.id, answer.id, {
      content: 'Full finished answer',
      status: 'done',
    })
    store.deleteConversation(conversation.id)
    await flushArchivedMessages()
    const records = vi
      .mocked(localAuthRequest)
      .mock.calls.filter(([path]) => path === 'chat/archive')
      .flatMap(
        ([, body]) =>
          (body as { records: { message: { id: string; content: string; updatedAt?: string } }[] })
            .records,
      )
    expect(store.conversations).toHaveLength(0)
    expect(
      records.some(
        (item) => item.message.id === question.id && item.message.content === 'A question',
      ),
    ).toBe(true)
    expect(
      records.some(
        (item) =>
          item.message.id === answer.id &&
          item.message.content === 'Full finished answer' &&
          item.message.updatedAt,
      ),
    ).toBe(true)
    expect(values.has('yxt_pending_chat_records:archive-fast-delete')).toBe(false)
  })
})
