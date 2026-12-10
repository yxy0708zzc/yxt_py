import type {
  ChatAnswer,
  ChatDocument,
  ChatMode,
  ChatQuestionCard,
  ChatToolCall,
  ChatVisionStats,
} from '../types/chat'
import { appPath } from '../utils/appPath'
import { randomId } from '../utils/randomId'
import { useAuthStore } from '../stores/auth'

export type ChatRequestErrorKind = 'safety' | 'service' | 'cancelled'

export class ChatRequestError extends Error {
  readonly kind: ChatRequestErrorKind
  readonly code?: string
  readonly status?: number

  constructor(
    kind: ChatRequestErrorKind,
    message: string,
    options: { code?: string; status?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause })
    this.name = 'ChatRequestError'
    this.kind = kind
    this.code = options.code
    this.status = options.status
  }
}

function classifyError(code: unknown): ChatRequestErrorKind {
  if (
    code === 'MODERATION_REJECTED' ||
    code === 'SAFETY_REJECTED' ||
    code === 'CONTENT_BLOCKED'
  )
    return 'safety'
  return 'service'
}

async function readErrorResponse(response: Response): Promise<ChatRequestError> {
  let payload: { code?: unknown; message?: unknown; detail?: unknown } = {}
  try {
    payload = (await response.json()) as typeof payload
  } catch {
    // Non-JSON gateway responses are treated as service failures.
  }
  const code = typeof payload.code === 'string' ? payload.code : undefined
  const message = typeof payload.message === 'string'
    ? payload.message
    : typeof payload.detail === 'string'
      ? payload.detail
      : '服务暂时不可用，请稍后重试。'
  const kind = classifyError(code)
  if (kind === 'safety')
    return new ChatRequestError(
      'safety',
      '该请求涉及可能造成伤害的具体实施内容，无法协助。你可以改为咨询预防、应急处置和求助渠道。',
      { code, status: response.status },
    )
  return new ChatRequestError('service', '服务暂时不可用，请稍后重试。', {
    code,
    status: response.status,
    cause: message,
  })
}

export interface AskAgentOptions {
  mode: ChatMode
  question: string
  sessionId: string
  conversationId: string
  userMessageId: string
  assistantMessageId: string
  requestId?: string
  location?: string
  attachmentIds?: string[]
  signal?: AbortSignal
  onUpdate: (content: string) => void
  onProgress?: (message: string) => void
  /** 模型通过工具生成了文档（.docx / .xlsx / .pdf） */
  onDocument?: (document: ChatDocument) => void
  /** 工具调用开始 / 结束 */
  onTool?: (tool: ChatToolCall) => void
  /** 模型通过 ask_user 向用户提问（一张卡片，可含多题） */
  onQuestion?: (card: ChatQuestionCard) => void
  /** 本轮视觉附件统计（哪些图/页真正送进了模型） */
  onVision?: (stats: ChatVisionStats) => void
  /** 附件文本达到单文件上限被截断（用于轻提示） */
  onAttachmentNotice?: (items: { filename: string; chars: number }[]) => void
  /** 用户对上一轮问题卡片的回答，随本次请求一起回传 */
  answers?: ChatAnswer[]
}

export async function askAgent(options: AskAgentOptions): Promise<string> {
  const controller = new AbortController()
  const cancel = () => controller.abort(new DOMException('已取消', 'AbortError'))
  let timedOut = false
  if (options.signal?.aborted) cancel()
  options.signal?.addEventListener('abort', cancel, { once: true })
  // Queue 20s + server generation 300s + transport margin. The governance
  // pipeline (检索→分析→草案→反思) legitimately takes up to ~150s; aborting
  // earlier turns a slow success into a failure. Never retry a POST blindly.
  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 200_000)
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const response = await fetch(appPath('/api/v1/chat/stream'), {
      method: 'POST',
      credentials: 'same-origin',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerId: useAuthStore().user?.id,
        request_id: options.requestId || randomId('request'),
        conversation_id: options.conversationId,
        session_id: options.sessionId,
        user_message_id: options.userMessageId,
        assistant_message_id: options.assistantMessageId,
        mode: options.mode,
        question: options.question,
        location: options.location,
        attachment_ids: options.attachmentIds || [],
        answers: options.answers || [],
      }),
    })
    if (!response.ok) throw await readErrorResponse(response)
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream'))
      throw new ChatRequestError('service', '服务暂时不可用，请稍后重试。', {
        status: response.status,
      })
    reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = '',
      output = '',
      completed = false
    const documents: ChatDocument[] = []
    let questionCard: ChatQuestionCard | null = null
    const consume = (frame: string) => {
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
      if (!data) return
      const event = JSON.parse(data) as {
        type: string
        delta?: string
        code?: string
        message?: string
        document?: ChatDocument
        name?: string
        label?: string
        status?: string
        summary?: string
        vision?: ChatVisionStats
        attachmentText?: { filename: string; chars: number }[]
      }
      if (event.type === 'progress' && typeof event.message === 'string') {
        options.onProgress?.(event.message)
        return
      }
      if (event.type === 'document' && event.document?.id) {
        documents.push(event.document)
        options.onDocument?.(event.document)
        return
      }
      if (event.type === 'tool' && typeof event.name === 'string') {
        const refs = Array.isArray((event as { refs?: unknown }).refs)
          ? ((event as { refs?: unknown[] }).refs as unknown[])
              .map((item) => String(item))
              .filter(Boolean)
          : []
        options.onTool?.({
          name: event.name,
          label: typeof event.label === 'string' && event.label ? event.label : event.name,
          status: event.status === 'done' ? 'done' : 'start',
          ...(typeof event.summary === 'string' && event.summary
            ? { summary: event.summary }
            : {}),
          ...(refs.length ? { refs } : {}),
        })
        return
      }
      if (event.type === 'question' && Array.isArray((event as { questions?: unknown }).questions)) {
        const card = event as unknown as ChatQuestionCard
        questionCard = { id: card.id, intro: card.intro || '', questions: card.questions }
        options.onQuestion?.(questionCard)
        return
      }
      if (event.type === 'error') {
        const code = typeof event.code === 'string' ? event.code : undefined
        const kind = classifyError(code)
        throw new ChatRequestError(
          kind,
          kind === 'safety'
            ? '该请求涉及可能造成伤害的具体实施内容，无法协助。你可以改为咨询预防、应急处置和求助渠道。'
            : '服务暂时不可用，请稍后重试。',
          { code },
        )
      }
      if (event.type === 'done') {
        completed = true
        if (event.vision && typeof event.vision.imagesUsed === 'number')
          options.onVision?.({ ...event.vision })
        if (Array.isArray(event.attachmentText) && event.attachmentText.length)
          options.onAttachmentNotice?.(event.attachmentText)
      }
      if (event.type === 'delta' && typeof event.delta === 'string') {
        output += event.delta
        if (output.length > 64_000)
          throw new ChatRequestError('service', '服务暂时不可用，请稍后重试。')
        options.onUpdate(output)
      }
    }
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() || ''
      frames.forEach(consume)
      if (done) {
        if (buffer.trim()) consume(buffer)
        break
      }
      if (buffer.length > 64_000)
        throw new ChatRequestError('service', '服务暂时不可用，请稍后重试。')
    }
    if (!completed || (!output.trim() && !documents.length && !questionCard))
      throw new ChatRequestError('service', '服务暂时不可用，请稍后重试。')
    return output
  } catch (error) {
    if (error instanceof ChatRequestError) throw error
    if (options.signal?.aborted && !timedOut)
      throw new ChatRequestError('cancelled', '已取消', { cause: error })
    throw new ChatRequestError('service', '服务暂时不可用，请稍后重试。', { cause: error })
  } finally {
    await reader?.cancel().catch(() => {})
    window.clearTimeout(timer)
    options.signal?.removeEventListener('abort', cancel)
  }
}
