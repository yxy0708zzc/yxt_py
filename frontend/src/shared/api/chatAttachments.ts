import { appPath } from '../utils/appPath'
import type { ChatAttachment } from '../types/chat'

const EXTENSIONS = ['txt', 'md', 'docx', 'pdf', 'csv', 'xlsx', 'png', 'jpg', 'jpeg', 'webp']
const MAX_FILE_BYTES = 10 * 1024 * 1024

export function validateChatFile(file: File): string | null {
  const extension = file.name.split('.').pop()?.toLowerCase() || ''
  if (!EXTENSIONS.includes(extension))
    return '仅支持 txt、md、docx、pdf、csv、xlsx、png、jpg、webp 格式。'
  if (!file.size) return '不能上传空文件。'
  if (file.size > MAX_FILE_BYTES) return '单个附件不能超过 10 MB。'
  return null
}

export async function uploadChatAttachment(
  file: File,
  conversationId: string,
  sessionId: string,
  signal?: AbortSignal,
): Promise<ChatAttachment> {
  const invalid = validateChatFile(file)
  if (invalid) throw new Error(invalid)
  const form = new FormData()
  form.append('conversation_id', conversationId)
  form.append('session_id', sessionId)
  form.append('file', file)
  const response = await fetch(appPath('/api/v1/chat/attachments'), {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
    signal,
  })
  const body = (await response.json().catch(() => ({}))) as {
    attachment_id?: string
    filename?: string
    size?: number
    message?: string
    data?: { attachment_id?: string; filename?: string; size?: number }
  }
  if (!response.ok) throw new Error(body.message || '附件上传失败，请稍后重试。')
  const result = body.data?.attachment_id ? body.data : body
  if (!result.attachment_id) throw new Error('附件上传结果无效，请重试。')
  return {
    id: result.attachment_id,
    filename: result.filename || file.name,
    size: result.size ?? file.size,
    status: 'ready',
  }
}

export async function listChatAttachments(conversationId: string): Promise<ChatAttachment[]> {
  const response = await fetch(
    appPath(`/api/v1/chat/attachments?conversation_id=${encodeURIComponent(conversationId)}`),
    { credentials: 'same-origin' },
  )
  if (!response.ok) throw new Error('无法获取附件列表。')
  const body = (await response.json()) as {
    attachments?: Array<{ attachment_id: string; filename: string; size: number; status?: 'ready' | 'bound' }>
    data?: { attachments?: Array<{ attachment_id: string; filename: string; size: number; status?: 'ready' | 'bound' }> }
  }
  const items = body.data?.attachments || body.attachments || []
  return items.map((item) => ({
    id: item.attachment_id,
    filename: item.filename,
    size: item.size,
    status: item.status || 'ready',
  }))
}

export async function deleteChatAttachment(
  conversationId: string,
  attachmentId: string,
): Promise<void> {
  const response = await fetch(appPath(`/api/v1/chat/attachments/${encodeURIComponent(attachmentId)}`), {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversation_id: conversationId }),
  })
  if (!response.ok) throw new Error('删除附件失败，请重试。')
}
