export const CHAT_MODES = ['对话交流', '深度分析', '方案定制', '知识问答'] as const

export type ChatMode = (typeof CHAT_MODES)[number]
export type ChatRole = 'user' | 'assistant'
export type ChatMessageStatus = 'sending' | 'streaming' | 'done' | 'error' | 'stopped'

export interface ChatAttachment {
  id: string
  filename: string
  size: number
  status: 'ready' | 'bound' | 'uploading' | 'error'
  error?: string
}

/** 一次工具调用（harness 轨迹），用于在回答里显式展示。 */
export interface ChatToolCall {
  name: string
  label: string
  status: 'start' | 'done'
  summary?: string
  /** 本次结果里可跳转的资料（`case:id` / `law:id` / `guide:id`），供轨迹点击用 */
  refs?: string[]
}

/** AI 生成的文档（docx / xlsx / pdf），附在回答下方展示与下载。 */export interface ChatDocument {
  id: string
  filename: string
  mime?: string
  size: number
  ext?: 'docx' | 'xlsx' | 'pdf'
  createdAt?: string
  /** 文档归属于哪一轮对话（二级目录的分组依据）。 */
  conversationId?: string
}

export interface ChatMessage {
  id: string
  role: ChatRole
  content: string
  createdAt: string
  updatedAt?: string
  mode?: ChatMode
  attachmentIds?: string[]
  attachmentDetails?: ChatAttachment[]
  /** 本轮 AI 生成的文档（工具输出），随消息一同归档。 */
  documents?: ChatDocument[]
  /** 本轮工具调用轨迹（检索、生成文档等）。 */
  tools?: ChatToolCall[]
  /** 本轮向用户提出的问题卡片（ask_user 工具）。 */
  questions?: ChatQuestionCard
  /** 用户对问题卡片的回答（存在用户消息上，只用于本次对话）。 */
  answers?: ChatAnswer[]
  /** 本轮视觉附件的使用情况（用于告知用户哪些没进去）。 */
  vision?: ChatVisionStats
  status: ChatMessageStatus
  /** 已撤回：不再参与模型上下文，只保留在记录里备查。 */
  retracted?: boolean
}

/** 视觉附件统计：实际送入模型的张数 / 被截掉的张数，以及扫描件页数。 */
export interface ChatVisionStats {
  imagesUsed: number
  imagesSkipped: number
  pdfPagesUsed: number
  pdfPagesTotal: number
}

/** 问题卡片里的单个选项。 */
export interface ChatQuestionOption {
  label: string
  value: string
}

/** 问题卡片里的单个问题。 */
export interface ChatQuestion {
  id: string
  question: string
  why?: string
  options: ChatQuestionOption[]
  multiSelect?: boolean
  allowCustom?: boolean
  customHint?: string
}

/** 一张问题卡片：1–5 题，前端分页展示。 */
export interface ChatQuestionCard {
  id: string
  intro?: string
  questions: ChatQuestion[]
}

/** 用户对某一题的回答；kind=skipped 表示跳过。 */
export interface ChatAnswer {
  questionId: string
  value: string
  kind: 'option' | 'custom' | 'skipped'
}

/** 项目：对话上层的文件夹，纯本地组织方式（不跨设备）。 */
export interface ChatProject {
  id: string
  name: string
  createdAt: string
}

export interface ChatConversation {
  id: string
  sessionId: string
  title: string
  mode: ChatMode
  pinned: boolean
  /** 归档后从常规分组移到「已归档」折叠区，不会删除记录。 */
  archived?: boolean
  /** 所属项目；空表示未归类。 */
  projectId?: string | null
  createdAt: string
  updatedAt: string
  /** 最后一次交流时间（提问或回答完成），侧栏排序只看它。 */
  lastMessageAt?: string
  messages: ChatMessage[]
  attachments?: ChatAttachment[]
}

export interface PlanCustomization {
  problemDescription: string
  location: string
  stakeholders: string
  constraints: string
  expectedOutcome: string
  timeline: string
  budget: string
  communityProfile: string
}
