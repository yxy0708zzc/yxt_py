import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { normalizeRemoteTools, useChatStore } from './chat'

describe('chat tool trail history', () => {
  it('merges paired start/done records into one finished call', () => {
    const merged = normalizeRemoteTools([
      { name: 'read_guide', label: '查阅指导文档', status: 'start' },
      { name: 'read_guide', label: '查阅指导文档', status: 'done', summary: '已读取《工作规范》' },
      { name: 'search_laws', label: '检索法律库', status: 'start' },
      { name: 'search_laws', label: '检索法律库', status: 'done', summary: '法律库暂无条目' },
    ])
    expect(merged).toHaveLength(2)
    expect(merged?.every((item) => item.status === 'done')).toBe(true)
    expect(merged?.map((item) => item.summary)).toEqual(['已读取《工作规范》', '法律库暂无条目'])
  })

  it('treats a leftover running call as finished so old messages do not blink', () => {
    const merged = normalizeRemoteTools([
      { name: 'make_pdf', label: '生成 PDF 文档', status: 'start' },
    ])
    expect(merged).toEqual([{ name: 'make_pdf', label: '生成 PDF 文档', status: 'done' }])
  })

  it('returns undefined for empty or missing values', () => {
    expect(normalizeRemoteTools(undefined)).toBeUndefined()
    expect(normalizeRemoteTools([])).toBeUndefined()
  })
})

describe('chat store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('creates a conversation and appends messages', () => {
    const store = useChatStore()
    const conversation = store.createConversation('对话交流', '如何组织一次居民议事会？')

    store.addMessage(conversation.id, {
      role: 'user',
      content: '如何组织一次居民议事会？',
      mode: '对话交流',
      status: 'done',
    })
    const reply = store.addMessage(conversation.id, {
      role: 'assistant',
      content: '',
      status: 'sending',
    })
    store.updateMessage(conversation.id, reply.id, {
      content: '先明确议题和参与人。',
      status: 'done',
    })

    expect(store.activeConversation?.messages).toHaveLength(2)
    expect(store.activeConversation?.messages[1]?.content).toBe('先明确议题和参与人。')
  })

  it('renames, pins and deletes a conversation', () => {
    const store = useChatStore()
    const conversation = store.createConversation('方案定制', '停车治理方案')

    store.renameConversation(conversation.id, '老旧小区停车治理')
    store.togglePinned(conversation.id)

    expect(store.activeConversation?.title).toBe('老旧小区停车治理')
    expect(store.orderedConversations[0]?.pinned).toBe(true)

    store.deleteConversation(conversation.id)
    expect(store.activeConversation).toBeNull()
    expect(store.conversations).toHaveLength(0)
  })

  it('orders by last message and ignores open / rename / mode changes', () => {
    const store = useChatStore()
    const older = store.createConversation('对话交流', '较早的问题')
    store.addMessage(older.id, { role: 'user', content: '较早的问题', status: 'done' })
    const newer = store.createConversation('对话交流', '较新的问题')
    store.addMessage(newer.id, { role: 'user', content: '较新的问题', status: 'done' })

    // 让较新会话的交流时间更晚
    older.messages[0]!.createdAt = '2026-01-01T00:00:00.000Z'
    older.lastMessageAt = '2026-01-01T00:00:00.000Z'
    newer.messages[0]!.createdAt = '2026-02-01T00:00:00.000Z'
    newer.lastMessageAt = '2026-02-01T00:00:00.000Z'

    expect(store.orderedConversations[0]?.id).toBe(newer.id)

    // 打开较早的会话、改名、切模式都不应让它跑到最前
    store.setActiveConversation(older.id)
    store.renameConversation(older.id, '改过名字')
    store.setConversationMode(older.id, '深度分析')

    expect(store.orderedConversations[0]?.id).toBe(newer.id)
  })
})
