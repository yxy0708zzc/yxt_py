<script setup lang="ts">
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  BookOpen,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FileType,
  FileUp,
  Folder,
  FolderOpen,
  Inbox,
  History,
  Import,
  MessageCircle,
  Mic,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Square,
  Volume2,
  VolumeX,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import DOMPurify from 'dompurify'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { askAgent, ChatRequestError } from '../../api/chat'
import {
  deleteChatAttachment,
  listChatAttachments,
  uploadChatAttachment,
  validateChatFile,
} from '../../api/chatAttachments'
import { generateConversationTitle } from '../../api/chatHistory'
import { BUSY_MESSAGE } from '../../utils/pageRecovery'
import { randomId } from '../../utils/randomId'
import logoLight from '../../assets/figma/brand-logo-light.png'
import analysisIcon from '../../assets/figma/chat-mode-analysis.svg'
import dialogueIcon from '../../assets/figma/chat-mode-dialogue.svg'
import knowledgeIcon from '../../assets/figma/chat-mode-knowledge.svg'
import planIcon from '../../assets/figma/chat-mode-plan.svg'
import { useChatStore } from '../../stores/chat'
import { useAuthStore } from '../../stores/auth'
import {
  type ChatAnswer,
  type ChatAttachment,
  type ChatConversation,
  type ChatDocument,
  type ChatMessage,
  type ChatMode,
  type ChatProject,
  type ChatQuestionCard,
  type ChatToolCall,
  type ChatVisionStats,
  type PlanCustomization,
} from '../../types/chat'
import { appPath, stripAppBase } from '../../utils/appPath'
import { formatPlanCustomization } from '../../utils/planCustomization'
import CustomPlanDrawer from './CustomPlanDrawer.vue'
import MarkdownMessage from './MarkdownMessage.vue'
import QuestionCard from './QuestionCard.vue'
import { useSpeechInput } from './useSpeechInput'
import { useSpeechOutput } from './useSpeechOutput'
import { takeSpeechSentences } from '../../utils/speechText'
import { usePageDraft } from '../../utils/pageDraft'

interface HistoryGroup {
  label: string
  items: ChatConversation[]
}

const chatStore = useChatStore()
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const { activeConversation, orderedConversations } = storeToRefs(chatStore)
const chatDraft = usePageDraft(
  () => `chat:${activeConversation.value?.id || 'new'}`,
  () => ({
    text: '',
    mode: activeConversation.value?.mode ?? ('对话交流' as ChatMode),
  }),
)
const draft = toRef(chatDraft.form, 'text')
const speech = useSpeechInput(draft)
const speechOutput = useSpeechOutput()
const voiceSettingsOpen = ref(false)
// 声音列表：自定义可滚动下拉，不用原生 select
const voiceListOpen = ref(false)
const voiceChoices = computed(() => [
  { id: '', label: '自动选择中文声音' },
  ...speechOutput.voices.value.map((voice) => ({
    id: voice.id,
    label: `${voice.name}（${voice.kind === 'cloud' ? '云端' : voice.lang}）`,
  })),
])
const currentVoiceLabel = computed(
  () =>
    voiceChoices.value.find((item) => item.id === speechOutput.selectedVoiceId.value)?.label ??
    '自动选择中文声音',
)
function chooseVoice(id: string) {
  speechOutput.selectVoice(id)
  voiceListOpen.value = false
}
const selectedMode = toRef(chatDraft.form, 'mode')
const sidebarDraft = usePageDraft('chat-sidebar', () => ({ open: true, width: 300 }))
const sidebarOpen = toRef(sidebarDraft.form, 'open')
const sidebarWidth = toRef(sidebarDraft.form, 'width')
const MIN_SIDEBAR = 220
const MAX_SIDEBAR = 520
let sidebarResize: { startX: number; startWidth: number } | null = null
const sidebarResizing = ref(false)

// 窄屏时侧栏变浮层，跨过 901px 断点时双向同步：变窄就收起，变宽就展开。
// 首次同步只记录当前断点，不改状态，以免刷新后覆盖用户上次的选择。
let lastWideViewport: boolean | null = null

function isWideViewport() {
  return window.matchMedia('(min-width: 901px)').matches
}

function syncSidebarWithViewport() {
  const wide = isWideViewport()
  if (lastWideViewport === null) {
    lastWideViewport = wide
    return
  }
  if (lastWideViewport === wide) return
  lastWideViewport = wide
  sidebarOpen.value = wide
}

function closeSidebarByUser() {
  sidebarOpen.value = false
}

function startSidebarResize(event: PointerEvent) {
  if (event.button !== 0) return
  sidebarResize = { startX: event.clientX, startWidth: sidebarWidth.value }
  sidebarResizing.value = true
  event.preventDefault()
}

function onSidebarResize(event: PointerEvent) {
  if (!sidebarResize) return
  const next = sidebarResize.startWidth + (event.clientX - sidebarResize.startX)
  sidebarWidth.value = Math.round(Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, next)))
}

function endSidebarResize() {
  if (!sidebarResize) return
  sidebarResize = null
  sidebarResizing.value = false
}
const openMenuId = ref<string | null>(null)
// 会话检索：展开后才显示输入框，输入即过滤标题
const searchOpen = ref(false)
const historyQuery = ref('')
// 已归档分组默认折叠
const archiveOpen = ref(false)
const chatScroll = ref<HTMLElement | null>(null)
const followLatest = ref(true)
const fileInput = ref<HTMLInputElement | null>(null)
const importInput = ref<HTMLInputElement | null>(null)
const attachmentError = ref('')
// 轻提示（附件超限、文本被截断等），3.5 秒自动消失
const transientNotice = ref('')
let transientTimer: number | undefined
function showTransientNotice(message: string) {
  transientNotice.value = message
  window.clearTimeout(transientTimer)
  transientTimer = window.setTimeout(() => {
    transientNotice.value = ''
  }, 3500)
}
const isUploadingAttachment = ref(false)
const isResponding = ref(false)
// 当前正在生成的 assistant 消息，用于在流式/工具调用期间持续显示进度
const streamingMessageId = ref('')
const progressMessage = ref('')
const customPlanOpen = ref(false)
const conversationDialog = ref<{
  type: 'rename' | 'delete'
  conversation: ChatConversation
} | null>(null)
const renameDraft = ref('')
const renameInput = ref<HTMLInputElement | null>(null)
// ---- 项目（对话上层的文件夹）----
const newChatPickerOpen = ref(false)
const pendingProjectId = ref<string | null>(null)
const creatingProject = ref(false)
const renamingProjectId = ref('')
const projectDraft = ref('')
const projectMenuId = ref('')
const collapsedProjects = ref<string[]>([])
let requestController: AbortController | null = null
let stoppedByUser = false
let speechRemainder = ''
let speechStreamedLength = 0

const modeOptions = [
  {
    mode: '对话交流',
    description: '快速咨询社区工作问题',
    icon: MessageCircle,
    asset: dialogueIcon,
  },
  {
    mode: '深度分析',
    description: '梳理成因、影响与关键矛盾',
    icon: ChartNoAxesCombined,
    asset: analysisIcon,
  },
  {
    mode: '方案定制',
    description: '生成分步骤治理行动方案',
    icon: ClipboardList,
    asset: planIcon,
  },
  {
    mode: '知识问答',
    description: '查询政策、流程与治理知识',
    icon: BookOpen,
    asset: knowledgeIcon,
  },
] satisfies Array<{
  mode: ChatMode
  description: string
  icon: typeof MessageCircle
  asset: string
}>


// 模式选择做成可收起的下拉：默认只显示当前模式，展开后才列出四种
const modeMenuOpen = ref(false)
const currentModeOption = computed(
  () => modeOptions.find((option) => option.mode === selectedMode.value) ?? modeOptions[0],
)
function chooseMode(mode: ChatMode) {
  modeMenuOpen.value = false
  selectMode(mode)
}
function closeFlyouts() {
  openMenuId.value = null
  modeMenuOpen.value = false
}

function formatExportTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}
function safeFileName(name: string) {
  return (
    name
      .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
      .replace(/\s+/g, '_')
      .slice(0, 40) || 'conversation'
  )
}
// 导出为 Markdown：纯文本、可被任何编辑器/知识库直接使用
function exportConversation(conversation: ChatConversation) {
  closeFlyouts()
  const lines: string[] = [
    `# ${conversation.title}`,
    '',
    `- 模式：${conversation.mode}`,
    `- 创建时间：${formatExportTime(conversation.createdAt)}`,
    `- 最后更新：${formatExportTime(conversation.updatedAt)}`,
    `- 消息数：${conversation.messages.length}`,
    '',
    '---',
    '',
  ]
  for (const message of conversation.messages) {
    const label = message.role === 'user' ? '我' : '亿心通'
    lines.push(`## ${label}`, '', (message.content || '').trim() || '（无内容）', '')
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${safeFileName(conversation.title)}-${new Date().toISOString().slice(0, 10)}.md`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

interface ImportedMessage {
  role: 'user' | 'assistant'
  content: string
}
// 导入：解析本系统导出的 Markdown（或 JSON）会话，重建为一个新会话。
// 消息会写入本地会话库，之后在该会话里提问时后端会自动带上这段上下文。
function parseImportedText(text: string, fallbackTitle: string) {
  const raw = text.replace(/^\uFEFF/, '').trim()
  if (raw.startsWith('{')) {
    try {
      const data = JSON.parse(raw) as { title?: unknown; mode?: unknown; messages?: unknown }
      if (Array.isArray(data.messages)) {
        const messages = data.messages
          .map((item) => {
            const record = item as { role?: unknown; content?: unknown } | null
            return {
              role: record?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
              content: String(record?.content ?? '').trim(),
            }
          })
          .filter((item) => item.content)
        if (messages.length)
          return {
            title: String(data.title ?? '').trim().slice(0, 60) || fallbackTitle,
            mode: supportedModes.has(data.mode as ChatMode) ? (data.mode as ChatMode) : null,
            messages,
          }
      }
    } catch {
      /* 不是合法 JSON，继续按 Markdown 解析 */
    }
  }

  const messages: ImportedMessage[] = []
  let title = ''
  let mode: ChatMode | null = null
  let role: ImportedMessage['role'] | null = null
  let buffer: string[] = []
  const flush = () => {
    const content = buffer.join('\n').trim()
    buffer = []
    if (role && content) messages.push({ role, content })
  }
  for (const line of raw.split(/\r?\n/)) {
    // 导出文件头里的「- 模式：对话交流」用于还原模式
    const modeLine = line.match(/^\s*[-*]\s*模式\s*[:：]\s*(.+?)\s*$/)
    if (modeLine && supportedModes.has(modeLine[1] as ChatMode)) {
      mode = modeLine[1] as ChatMode
      continue
    }
    const heading = line.match(/^##\s+(.+?)\s*$/)
    if (heading) {
      const label = heading[1].trim()
      if (label === '我' || label === '用户' || /^user$/i.test(label)) {
        flush()
        role = 'user'
        continue
      }
      if (label === '亿心通' || label === '助手' || /^assistant$/i.test(label)) {
        flush()
        role = 'assistant'
        continue
      }
    }
    if (!title) {
      const heading1 = line.match(/^#\s+(.+?)\s*$/)
      if (heading1) {
        title = heading1[1].trim()
        continue
      }
    }
    if (role) buffer.push(line)
  }
  flush()
  if (messages.length) return { title: title.slice(0, 60) || fallbackTitle, mode, messages }
  // 没有对话结构时，把整篇当作背景资料放进一条提问
  if (!raw) return { title: fallbackTitle, mode, messages: [] as ImportedMessage[] }
  return {
    title: fallbackTitle,
    mode,
    messages: [{ role: 'user' as const, content: raw }],
  }
}
async function importConversationFile(file: File) {
  try {
    const text = await file.text()
    const fallbackTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || '导入的对话'
    const parsed = parseImportedText(text, fallbackTitle)
    if (!parsed.messages.length) return
    const conversation = chatStore.createConversation(parsed.mode ?? selectedMode.value, parsed.title)
    if (parsed.mode) chatStore.setConversationMode(conversation.id, parsed.mode)
    chatStore.renameConversation(conversation.id, parsed.title)
    for (const message of parsed.messages) {
      chatStore.addMessage(conversation.id, {
        role: message.role,
        content: message.content,
        status: 'done',
      })
    }
    chatStore.setActiveConversation(conversation.id)
    selectedMode.value = conversation.mode
    followLatest.value = true
  } catch (error) {
    console.warn('导入对话失败', error)
  }
}
function selectImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void importConversationFile(file)
}
const supportedModes = new Set<ChatMode>(modeOptions.map((option) => option.mode))

watch(
  () => [route.query.mode, route.query.customize] as const,
  ([mode, customize]) => {
    if (typeof mode === 'string' && supportedModes.has(mode as ChatMode)) {
      selectedMode.value = mode as ChatMode
      if (activeConversation.value) {
        chatStore.setConversationMode(activeConversation.value.id, selectedMode.value)
      }
    }
    if (customize === '1' && selectedMode.value === '方案定制') customPlanOpen.value = true
    if (mode !== undefined || customize !== undefined) {
      // Product links are one-time commands, not a reason to reopen/reapply on every return.
      const query = { ...route.query }
      delete query.mode
      delete query.customize
      void router.replace({ path: '/chat', query })
    }
  },
  { immediate: true },
)

const messages = computed(() => activeConversation.value?.messages ?? [])

// 最近一轮问答：最后一条用户提问 + 它之后的回答，用于「撤回」
const lastExchange = computed(() => {
  const list = messages.value
  let userIndex = -1
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (list[index].role === 'user') {
      userIndex = index
      break
    }
  }
  if (userIndex < 0) return null
  return {
    userMessage: list[userIndex],
    ids: list.slice(userIndex).map((message) => message.id),
  }
})
const canRetract = computed(() => Boolean(lastExchange.value) && !isResponding.value)
const lastUserMessageId = computed(() => {
  const list = messages.value
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (list[index].role === 'user') return list[index].id
  }
  return ''
})
// 工具调用：未结束时展开，回答结束自动折叠；用户点过之后以手动状态为准
const expandedTools = ref<Record<string, boolean>>({})

function isToolsOpen(message: ChatMessage) {
  const manual = expandedTools.value[message.id]
  if (manual !== undefined) return manual
  return message.status === 'streaming' || message.status === 'sending'
}

function isStreamingMessage(message: ChatMessage) {
  return message.status === 'streaming' || message.status === 'sending'
}

// 工具调用是否真的还在跑：状态为 start 且消息仍在生成中（历史里残留的 start 不再闪烁）
function isToolRunning(tool: ChatToolCall, message: ChatMessage) {
  return tool.status === 'start' && isStreamingMessage(message)
}

function runningToolLabel(message: ChatMessage) {
  const running = isStreamingMessage(message)
    ? message.tools?.find((item) => item.status === 'start')
    : undefined
  if (running) return `调用${running.label}`
  return `工具调用 · ${message.tools?.length ?? 0} 步`
}

function toggleTools(message: ChatMessage) {
  expandedTools.value = {
    ...expandedTools.value,
    [message.id]: !isToolsOpen(message),
  }
}

// 资料库引用：`case:ID` / `law:ID` / `guide:ID` → 资料库原文页
function refHref(ref: string) {
  const [kind, ...rest] = ref.split(':')
  const id = rest.join(':')
  const tab = kind === 'case' ? 'cases' : kind === 'law' ? 'laws' : 'guides'
  return `/workspace/library?tab=${tab}&id=${encodeURIComponent(id)}`
}

function openRef(ref: string) {
  if (!ref) return
  void router.push(refHref(ref))
}

// 正文里的引用角标：拦下来做站内跳转，不新开标签页、不丢草稿
function onCiteClick(event: MouseEvent) {
  const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a.chat-cite')
  if (!link) return
  const href = link.getAttribute('href')
  if (!href) return
  event.preventDefault()
  void router.push(stripAppBase(href))
}

// 复制消息正文：优先用剪贴板 API，非安全上下文回退到临时 textarea
const copiedMessageId = ref('')
let copyTimer: number | undefined

async function copyMessage(message: ChatMessage) {
  const text = message.content ?? ''
  if (!text) return
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  copiedMessageId.value = message.id
  window.clearTimeout(copyTimer)
  copyTimer = window.setTimeout(() => {
    copiedMessageId.value = ''
  }, 1600)
}

// AI 生成的文档：列表卡片 + 预览（docx 由服务端转成 HTML 后消毒展示）
const documentPreview = ref<{ id: string; filename: string; html: string; pdf: boolean } | null>(
  null,
)
const documentPreviewLoading = ref(false)
function documentUrl(id: string) {
  return appPath(`/api/v1/documents/${id}`)
}
function documentExt(document: ChatDocument): 'docx' | 'xlsx' | 'pdf' {
  const ext = document.ext || document.filename.split('.').pop() || 'docx'
  return ext === 'xlsx' || ext === 'pdf' ? ext : 'docx'
}
function documentKindLabel(document: ChatDocument) {
  const ext = documentExt(document)
  return ext === 'xlsx' ? 'Excel 表格' : ext === 'pdf' ? 'PDF 文档' : 'Word 文档'
}
function documentIcon(document: ChatDocument) {
  const ext = documentExt(document)
  return ext === 'xlsx' ? FileSpreadsheet : ext === 'pdf' ? FileType : FileText
}
function formatDocumentSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}
async function openDocument(document: ChatDocument) {
  if (documentPreviewLoading.value) return
  // PDF 交给浏览器内置查看器（iframe），docx/xlsx 由服务端转成 HTML
  if (documentExt(document) === 'pdf') {
    documentPreview.value = {
      id: document.id,
      filename: document.filename,
      html: '',
      pdf: true,
    }
    return
  }
  documentPreviewLoading.value = true
  try {
    const response = await fetch(`${documentUrl(document.id)}/preview`, {
      credentials: 'same-origin',
    })
    if (!response.ok) throw new Error('PREVIEW_FAILED')
    const html = await response.text()
    documentPreview.value = {
      id: document.id,
      filename: document.filename,
      html: DOMPurify.sanitize(html),
      pdf: false,
    }
  } catch {
    window.open(documentUrl(document.id), '_blank', 'noopener')
  } finally {
    documentPreviewLoading.value = false
  }
}
function closeDocumentPreview() {
  documentPreview.value = null
}

// 个人文件库：列出当前账户生成过的全部文档，按对话分组（对话 → 文档）
const libraryOpen = ref(false)
const libraryLoading = ref(false)
const libraryDocuments = ref<ChatDocument[]>([])
interface LibraryConversation {
  id: string
  title: string
  count: number
  latestAt: string
}
const libraryConversations = ref<LibraryConversation[]>([])
const collapsedLibraryGroups = ref<string[]>([])
const libraryQuery = ref('')
const libraryFilter = ref<'all' | 'docx' | 'xlsx' | 'pdf'>('all')
const librarySort = ref<'newest' | 'oldest'>('newest')
const libraryFilters = [
  { value: 'all' as const, label: '全部' },
  { value: 'docx' as const, label: 'Word' },
  { value: 'xlsx' as const, label: 'Excel' },
  { value: 'pdf' as const, label: 'PDF' },
]
function toggleLibrarySort() {
  librarySort.value = librarySort.value === 'newest' ? 'oldest' : 'newest'
}
const filteredLibraryDocuments = computed(() => {
  const query = libraryQuery.value.trim().toLowerCase()
  const list = libraryDocuments.value.filter((item) => {
    if (libraryFilter.value !== 'all' && documentExt(item) !== libraryFilter.value) return false
    return !query || item.filename.toLowerCase().includes(query)
  })
  return [...list].sort((left, right) => {
    const a = new Date(left.createdAt ?? 0).getTime() || 0
    const b = new Date(right.createdAt ?? 0).getTime() || 0
    return librarySort.value === 'newest' ? b - a : a - b
  })
})
// 二级目录：对话（一级）→ 该对话生成的文档（二级）
const libraryGroups = computed(() => {
  const groups = new Map<
    string,
    { id: string; title: string; latestAt: string; documents: ChatDocument[] }
  >()
  for (const document of filteredLibraryDocuments.value) {
    const id = document.conversationId || 'unknown'
    let group = groups.get(id)
    if (!group) {
      const meta = libraryConversations.value.find((item) => item.id === id)
      group = {
        id,
        title: meta?.title || '历史对话',
        latestAt: meta?.latestAt || document.createdAt || '',
        documents: [],
      }
      groups.set(id, group)
    }
    group.documents.push(document)
  }
  return [...groups.values()]
})
async function openLibrary() {
  libraryOpen.value = true
  libraryLoading.value = true
  try {
    const response = await fetch(appPath('/api/v1/documents'), { credentials: 'same-origin' })
    if (!response.ok) throw new Error('LOAD_FAILED')
    const data = (await response.json()) as {
      documents?: ChatDocument[]
      conversations?: LibraryConversation[]
    }
    libraryDocuments.value = Array.isArray(data.documents) ? data.documents : []
    libraryConversations.value = Array.isArray(data.conversations) ? data.conversations : []
  } catch {
    libraryDocuments.value = []
    libraryConversations.value = []
  } finally {
    libraryLoading.value = false
  }
}
function toggleLibraryGroup(id: string) {
  collapsedLibraryGroups.value = collapsedLibraryGroups.value.includes(id)
    ? collapsedLibraryGroups.value.filter((item) => item !== id)
    : [...collapsedLibraryGroups.value, id]
}
function formatDocumentTime(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN')
}
const attachments = computed(() => (activeConversation.value?.attachments ?? []).filter((item) => item.status === 'ready'))
const hasConversation = computed(() => messages.value.length > 0)

function ensureAttachmentConversation() {
  if (activeConversation.value) return activeConversation.value
  const created = chatStore.createConversation(
    selectedMode.value,
    draft.value.trim() || '附件资料',
    pendingProjectId.value,
  )
  pendingProjectId.value = null
  return created
}

async function uploadAttachments(files: File[]) {
  if (!files.length || isUploadingAttachment.value || isResponding.value) return
  attachmentError.value = ''
  isUploadingAttachment.value = true
  const conversation = ensureAttachmentConversation()
  if ((conversation.attachments?.length || 0) + files.length > 12) {
    isUploadingAttachment.value = false
    showTransientNotice('这段对话的附件数量已达上限。')
    return
  }
  try {
    for (const file of files) {
      const invalid = validateChatFile(file)
      if (invalid) {
        showTransientNotice(invalid)
        continue
      }
      if ((conversation.attachments || []).reduce((sum, item) => sum + item.size, 0) + file.size > 25 * 1024 * 1024) {
        showTransientNotice('当前对话附件总量不能超过 25 MB。')
        break
      }
      try {
        const attachment = await uploadChatAttachment(file, conversation.id, conversation.sessionId)
        chatStore.setAttachments(conversation.id, [...(conversation.attachments || []), attachment])
      } catch (error) {
        showTransientNotice(error instanceof Error ? error.message : '附件上传失败。')
      }
    }
  } finally {
    isUploadingAttachment.value = false
  }
}

async function selectAttachments(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  await uploadAttachments(files)
}

// 把文件拖进输入区：与点选文件走同一套上传流程
const isDraggingFiles = ref(false)
let dragDepth = 0

function isFileDrag(event: DragEvent) {
  return Array.from(event.dataTransfer?.types || []).includes('Files')
}

function onComposerDragEnter(event: DragEvent) {
  if (!isFileDrag(event)) return
  event.preventDefault()
  dragDepth += 1
  isDraggingFiles.value = true
}

function onComposerDragOver(event: DragEvent) {
  if (!isFileDrag(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onComposerDragLeave(event: DragEvent) {
  if (!isFileDrag(event)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) isDraggingFiles.value = false
}

async function onComposerDrop(event: DragEvent) {
  if (!isFileDrag(event)) return
  event.preventDefault()
  dragDepth = 0
  isDraggingFiles.value = false
  await uploadAttachments(Array.from(event.dataTransfer?.files || []))
}

async function removeAttachment(attachment: ChatAttachment) {
  const conversation = activeConversation.value
  if (!conversation || isResponding.value) return
  try {
    await deleteChatAttachment(conversation.id, attachment.id)
    chatStore.setAttachments(conversation.id, (conversation.attachments || []).filter((item) => item.id !== attachment.id))
    attachmentError.value = ''
  } catch (error) {
    attachmentError.value = error instanceof Error ? error.message : '删除附件失败。'
  }
}

async function refreshAttachments(conversation: ChatConversation) {
  try {
    const remote = await listChatAttachments(conversation.id)
    if (!isUploadingAttachment.value && activeConversation.value?.id === conversation.id)
      chatStore.setAttachments(conversation.id, remote.filter((item) => item.status === 'ready'))
  } catch {
    // 本地保留附件元数据；发送时服务端仍会校验是否过期。
  }
}

watch(() => activeConversation.value?.id, (id) => {
  attachmentError.value = ''
  if (id && activeConversation.value) void refreshAttachments(activeConversation.value)
})
const defaultPlanLocation = computed(() => {
  try {
    return (
      window.localStorage.getItem('yixintong_region') || import.meta.env.VITE_DEFAULT_LOCATION || ''
    )
  } catch {
    return import.meta.env.VITE_DEFAULT_LOCATION || ''
  }
})

const normalizedQuery = computed(() => historyQuery.value.trim().toLowerCase())
const searching = computed(() => searchOpen.value || normalizedQuery.value.length > 0)
function matchesQuery(conversation: ChatConversation) {
  const query = normalizedQuery.value
  if (!query) return true
  return (
    conversation.title.toLowerCase().includes(query) ||
    conversation.mode.toLowerCase().includes(query)
  )
}
// 归档会话不进常规分组，只在底部「已归档」折叠区出现
const visibleConversations = computed(() =>
  orderedConversations.value.filter((item) => !item.archived && matchesQuery(item)),
)
const archivedConversations = computed(() =>
  orderedConversations.value.filter((item) => item.archived && matchesQuery(item)),
)
// 项目分组：对话是项目的二级结构；未归类的对话仍按时间分组
const projectGroups = computed(() =>
  chatStore.projects.map((project) => ({
    project,
    items: visibleConversations.value.filter((item) => item.projectId === project.id),
  })),
)
// 红边标记当前对话所在位置：有项目挂在项目头，未归类挂在时间分组标题
const activeProjectId = computed(() => activeConversation.value?.projectId ?? null)
const activeLooseGroupLabel = computed(() => {
  if (activeProjectId.value) return ''
  const id = activeConversation.value?.id
  if (!id) return ''
  return historyGroups.value.find((group) => group.items.some((item) => item.id === id))?.label ?? ''
})
const pendingProjectName = computed(() => {
  const projectId = activeConversation.value?.projectId
  if (!projectId || hasConversation.value) return ''
  return chatStore.projects.find((item) => item.id === projectId)?.name ?? ''
})
const historyGroups = computed<HistoryGroup[]>(() => {
  const now = Date.now()
  const day = 24 * 60 * 60 * 1000
  const loose = visibleConversations.value.filter((item) => !item.projectId)
  const unpinned = loose.filter((item) => !item.pinned)
  return [
    {
      label: '置顶',
      items: loose.filter((item) => item.pinned),
    },
    {
      label: '7 天内',
      items: unpinned.filter((item) => now - new Date(item.updatedAt).getTime() < 7 * day),
    },
    {
      label: '30 天内',
      items: unpinned.filter((item) => {
        const age = now - new Date(item.updatedAt).getTime()
        return age >= 7 * day && age < 30 * day
      }),
    },
    {
      label: '更早',
      items: unpinned.filter((item) => now - new Date(item.updatedAt).getTime() >= 30 * day),
    },
  ].filter((group) => group.items.length > 0)
})

watch(
  () => activeConversation.value?.id,
  () => {
    speech.cancel()
    speechOutput.stop()
    selectedMode.value = activeConversation.value?.mode ?? selectedMode.value
    openMenuId.value = null
    scrollToBottom(true)
  },
  { flush: 'sync' }, // Stop the old microphone before the draft key switches conversations.
)

function onChatScroll() {
  const element = chatScroll.value
  if (!element) return
  followLatest.value = element.scrollHeight - element.scrollTop - element.clientHeight <= 80
}

function scrollToBottom(force = false, conversationId = activeConversation.value?.id) {
  if (force) followLatest.value = true
  void nextTick(() => {
    if (conversationId !== activeConversation.value?.id || (!force && !followLatest.value)) return
    const element = chatScroll.value
    if (element) element.scrollTop = element.scrollHeight
  })
}

async function runAssistant(
  conversation: ChatConversation,
  question: string,
  assistantMessage: ChatMessage,
  location?: string,
) {
  requestController?.abort()
  speechOutput.stop()
  speechRemainder = ''
  speechStreamedLength = 0
  requestController = new AbortController()
  const controller = requestController
  stoppedByUser = false
  isResponding.value = true
  streamingMessageId.value = assistantMessage.id
  progressMessage.value = '正在检查问题并准备回答…'

  try {
    const assistantIndex = conversation.messages.findIndex(
      (message) => message.id === assistantMessage.id,
    )
    const previousUserMessage =
      conversation.messages
        .slice(0, assistantIndex < 0 ? undefined : assistantIndex)
        .reverse()
        .find((message) => message.role === 'user') ?? null
    const content = await askAgent({
      mode: conversation.mode,
      question,
      sessionId: conversation.sessionId,
      conversationId: conversation.id,
      userMessageId: previousUserMessage?.id || randomId('message'),
      assistantMessageId: assistantMessage.id,
      location: location || defaultPlanLocation.value || undefined,
      attachmentIds: previousUserMessage?.attachmentIds || [],
      answers: previousUserMessage?.answers || [],
      signal: controller.signal,
      onProgress(nextProgress) {
        progressMessage.value = nextProgress
      },
      onQuestion(card: ChatQuestionCard) {
        chatStore.updateMessage(conversation.id, assistantMessage.id, { questions: card })
        scrollToBottom(false, conversation.id)
      },
      onVision(stats: ChatVisionStats) {
        chatStore.updateMessage(conversation.id, assistantMessage.id, { vision: stats })
      },
      onAttachmentNotice(items) {
        const names = items.map((item) => `《${item.filename}》`).join('、')
        showTransientNotice(`${names}内容较长，本次只读取了前 ${items[0]?.chars || 16384} 字。`)
      },
      onDocument(document) {
        const current = activeConversation.value?.messages.find(
          (item) => item.id === assistantMessage.id,
        )
        const existing = current?.documents ?? []
        if (existing.some((item) => item.id === document.id)) return
        chatStore.updateMessage(conversation.id, assistantMessage.id, {
          documents: [...existing, document],
        })
        scrollToBottom(false, conversation.id)
      },
      onTool(tool: ChatToolCall) {
        const current = activeConversation.value?.messages.find(
          (item) => item.id === assistantMessage.id,
        )
        const list = [...(current?.tools ?? [])]
        if (tool.status === 'start') {
          list.push(tool)
        } else {
          // 结束事件回填到最近一个同名且仍在进行的调用上：一次调用只占一个框，
          // 结束后同一个框的文案从「调用 X」变成结果摘要。
          let matched = false
          for (let index = list.length - 1; index >= 0; index -= 1) {
            if (list[index].name === tool.name && list[index].status === 'start') {
              list[index] = {
                ...list[index],
                status: 'done',
                summary: tool.summary,
                ...(tool.refs?.length ? { refs: tool.refs } : {}),
              }
              matched = true
              break
            }
          }
          if (!matched) list.push({ ...tool, status: 'done' })
        }
        chatStore.updateMessage(conversation.id, assistantMessage.id, { tools: list })
        scrollToBottom(false, conversation.id)
      },
      onUpdate(nextContent) {
        chatStore.updateMessage(conversation.id, assistantMessage.id, {
          content: nextContent,
          status: 'streaming',
        })
        if (activeConversation.value?.id === conversation.id && speechOutput.enabled.value) {
          const delta = nextContent.slice(speechStreamedLength)
          speechStreamedLength = nextContent.length
          const parsed = takeSpeechSentences(speechRemainder + delta)
          speechRemainder = parsed.remainder
          parsed.sentences.forEach((sentence) => speechOutput.enqueue(sentence))
        }
        scrollToBottom(false, conversation.id)
      },
    })
    if (controller.signal.aborted || stoppedByUser) {
      speechRemainder = ''
      speechStreamedLength = 0
      speechOutput.stop()
      chatStore.updateMessage(conversation.id, assistantMessage.id, {
        content: assistantMessage.content || '已停止生成。',
        status: 'stopped',
      })
      return
    }
    const storedMessage = activeConversation.value?.messages.find(
      (message) => message.id === assistantMessage.id,
    )
    chatStore.updateMessage(conversation.id, assistantMessage.id, {
      content: content || (storedMessage?.questions ? '' : '暂未收到回复，请稍后重试。'),
      status: 'done',
    })
    // 首轮回答结束后让模型起名（后端保存，不覆盖用户改名）
    if (conversation.messages.filter((item) => item.role === 'user').length <= 1) {
      void generateConversationTitle(conversation.id)
        .then((title) => {
          if (title) chatStore.applyServerTitle(conversation.id, title)
        })
        .catch(() => {})
    }
    if (content && activeConversation.value?.id === conversation.id) {
      if (!speechOutput.cloudActive.value) {
        speechOutput.speak(content)
      }
      const parsed = takeSpeechSentences(speechRemainder + content.slice(speechStreamedLength), true)
      speechRemainder = ''
      speechStreamedLength = 0
      if (speechOutput.cloudActive.value) {
        parsed.sentences.forEach((sentence) => speechOutput.enqueue(sentence))
        speechOutput.finish()
      }
    }
  } catch (error) {
    if (
      stoppedByUser ||
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof ChatRequestError && error.kind === 'cancelled')
    ) {
      speechOutput.stop()
      speechRemainder = ''
      speechStreamedLength = 0
      chatStore.updateMessage(conversation.id, assistantMessage.id, {
        content: assistantMessage.content || '已停止生成。',
        status: 'stopped',
      })
    } else {
      speechOutput.stop()
      speechRemainder = ''
      speechStreamedLength = 0
      chatStore.updateMessage(conversation.id, assistantMessage.id, {
        content: error instanceof ChatRequestError ? error.message : BUSY_MESSAGE,
        status: 'error',
      })
    }
  } finally {
    if (requestController === controller) {
      requestController = null
      isResponding.value = false
      progressMessage.value = ''
      streamingMessageId.value = ''
    }
    scrollToBottom(false, conversation.id)
  }
}

/** 问题卡片之后是否已有用户回答（决定卡片是否只读） */
function answerMessageOf(questionMessage: ChatMessage): ChatMessage | undefined {
  const messages = activeConversation.value?.messages ?? []
  const start = messages.findIndex((message) => message.id === questionMessage.id)
  if (start < 0) return undefined
  return messages
    .slice(start + 1)
    .find((message) => message.role === 'user' && Boolean(message.answers?.length))
}

/** 图片 / 扫描件超出上限时的提示文案；没超就返回空串不显示 */
function visionNotice(message: ChatMessage): string {
  const stats = message.vision
  if (!stats) return ''
  const parts: string[] = []
  if (stats.imagesSkipped > 0)
    parts.push(
      `附件图片较多，本轮已分析 ${stats.imagesUsed} 张，另有 ${stats.imagesSkipped} 张未参与识别（单轮上限 5 张）`,
    )
  if (stats.pdfPagesTotal > 0 && stats.pdfPagesUsed < stats.pdfPagesTotal)
    parts.push(
      `扫描件共 ${stats.pdfPagesTotal} 页，本次只分析了前 ${stats.pdfPagesUsed} 页，后面的页面没有看到`,
    )
  return parts.join('；')
}

/** 提交问题卡片的回答：拼成一条用户消息，继续同一话题 */
async function submitAnswers(questionMessage: ChatMessage, answers: ChatAnswer[]) {
  const card = questionMessage.questions
  const conversation = activeConversation.value
  if (!card || !conversation || isResponding.value) return
  const lines = card.questions.map((question, index) => {
    const answer = answers.find((item) => item.questionId === question.id)
    const value = answer && answer.kind !== 'skipped' ? answer.value : '已跳过'
    return `${index + 1}. ${question.question}：${value}`
  })
  const text = `我的补充：\n${lines.join('\n')}`
  chatStore.addMessage(conversation.id, {
    role: 'user',
    content: text,
    mode: conversation.mode,
    answers,
    status: 'done',
  })
  const assistantMessage = chatStore.addMessage(conversation.id, {
    role: 'assistant',
    content: '',
    status: 'sending',
  })
  scrollToBottom(true)
  await runAssistant(conversation, text, assistantMessage)
}

async function sendQuestion(value?: string, options?: { location?: string; title?: string }) {  if (speech.listening.value) speech.cancel()
  // 工作区允许未登录浏览，但对话接口需要会话；直接引导登录，避免回一个 401
  if (!auth.isLoggedIn) {
    void router.push({ path: '/login', query: { redirect: route.fullPath } })
    return
  }
  // 开始对话后自动收起模式菜单
  modeMenuOpen.value = false
  const question = (value ?? draft.value).trim()
  if ((!question && !attachments.value.length) || isResponding.value || isUploadingAttachment.value) return
  const selectedAttachments = [...attachments.value]
  const submittedQuestion = question || '请根据附件内容进行分析并总结重点。'
  // Clear the source draft before changing the active conversation/draft key.
  chatDraft.replace({ text: '', mode: selectedMode.value }, true)

  let conversation = activeConversation.value
  if (!conversation) {
    conversation = chatStore.createConversation(
      selectedMode.value,
      options?.title || submittedQuestion,
      pendingProjectId.value,
    )
    pendingProjectId.value = null
  } else {
    chatStore.setConversationMode(conversation.id, selectedMode.value)
    conversation = activeConversation.value ?? conversation
  }

  chatStore.addMessage(conversation.id, {
    role: 'user',
    content: submittedQuestion,
    mode: selectedMode.value,
    attachmentIds: selectedAttachments.map((item) => item.id),
    attachmentDetails: selectedAttachments,
    status: 'done',
  })
  const assistantMessage = chatStore.addMessage(conversation.id, {
    role: 'assistant',
    content: '',
    status: 'sending',
  })
  chatStore.setAttachments(
    conversation.id,
    (conversation.attachments || []).filter((item) => !selectedAttachments.some((sent) => sent.id === item.id)),
  )
  draft.value = ''
  scrollToBottom(true)
  await runAssistant(conversation, submittedQuestion, assistantMessage, options?.location)
}

async function retryMessage(messageId: string) {
  if (!activeConversation.value || isResponding.value) return
  const messageIndex = activeConversation.value.messages.findIndex(
    (message) => message.id === messageId,
  )
  const userMessage = [...activeConversation.value.messages.slice(0, messageIndex)]
    .reverse()
    .find((message) => message.role === 'user')
  const assistantMessage = activeConversation.value.messages[messageIndex]
  if (!userMessage || !assistantMessage) return
  const retryMode = userMessage.mode ?? activeConversation.value.mode
  selectedMode.value = retryMode
  chatStore.setConversationMode(activeConversation.value.id, retryMode)
  chatStore.updateMessage(activeConversation.value.id, messageId, {
    content: '',
    status: 'sending',
  })
  await runAssistant(activeConversation.value, userMessage.content, assistantMessage)
}

function stopGeneration() {
  if (!requestController) return
  stoppedByUser = true
  requestController.abort()
}

// 语音输入：按住说话，松开（或移出按钮 / 取消触摸）即结束识别
const voicePressing = ref(false)

function beginVoiceInput() {
  if (isResponding.value || voicePressing.value) return
  voicePressing.value = true
  speech.start()
  if (!speech.listening.value) voicePressing.value = false
}

function endVoiceInput() {
  if (!voicePressing.value) return
  voicePressing.value = false
  speech.stop()
}

// 撤回最近一轮：删掉提问与回答，并把这句输入放回输入框
function retractLastExchange() {
  if (!activeConversation.value || isResponding.value) return
  const exchange = lastExchange.value
  if (!exchange) return
  speech.cancel()
  const restored = exchange.userMessage.content
  if (exchange.userMessage.mode) {
    selectedMode.value = exchange.userMessage.mode
    chatStore.setConversationMode(activeConversation.value.id, exchange.userMessage.mode)
  }
  chatStore.removeMessages(activeConversation.value.id, exchange.ids)
  draft.value = restored
  void nextTick(() => {
    const textarea = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="对话内容"]')
    textarea?.focus()
    textarea?.setSelectionRange(restored.length, restored.length)
  })
}

function startNewConversation() {
  // 每次新建都先选项目（没有项目时也能在这里创建第一个）
  newChatPickerOpen.value = !newChatPickerOpen.value
  projectMenuId.value = ''
}

function beginNewConversation(projectId: string | null) {
  speech.cancel()
  stopGeneration()
  customPlanOpen.value = false
  // 上一个没发消息的空对话直接丢掉，不留痕迹
  chatStore.discardEmptyConversations()
  if (projectId) {
    // 对话创建后要能立刻看到它，所以把该项目展开
    collapsedProjects.value = collapsedProjects.value.filter((item) => item !== projectId)
  }
  newChatPickerOpen.value = false
  projectMenuId.value = ''
  chatStore.createConversation(selectedMode.value, '新对话', projectId)
  pendingProjectId.value = null
  draft.value = ''
  syncSidebarWithViewport()
}

function submitCreateProject() {
  const project = chatStore.createProject(projectDraft.value)
  projectDraft.value = ''
  creatingProject.value = false
  if (project) beginNewConversation(project.id)
}

function toggleProjectOpen(id: string) {
  const opening = collapsedProjects.value.includes(id)
  collapsedProjects.value = opening
    ? collapsedProjects.value.filter((item) => item !== id)
    : [...collapsedProjects.value, id]
  // 展开一个不是当前所在的项目：顺带进入它，红边跟着点击走
  if (opening && activeProjectId.value !== id) {
    const latest = projectGroups.value.find((item) => item.project.id === id)?.items[0]
    if (latest) openConversation(latest.id)
    else beginNewConversation(id)
  }
}

function toggleProjectMenu(id: string) {
  projectMenuId.value = projectMenuId.value === id ? '' : id
  openMenuId.value = null
}

function startRenameProject(project: ChatProject) {
  projectMenuId.value = ''
  renamingProjectId.value = project.id
  projectDraft.value = project.name
}

function submitRenameProject() {
  if (!renamingProjectId.value) return
  chatStore.renameProject(renamingProjectId.value, projectDraft.value)
  renamingProjectId.value = ''
  projectDraft.value = ''
}

/** 删除项目不会删对话，里面的对话回到「未归类」。 */
function removeProject(project: ChatProject) {
  projectMenuId.value = ''
  chatStore.deleteProject(project.id)
  if (pendingProjectId.value === project.id) pendingProjectId.value = null
}

function openConversation(id: string) {
  speech.cancel()
  if (isResponding.value) stopGeneration()
  if (id !== activeConversation.value?.id) chatStore.discardEmptyConversations()
  chatStore.setActiveConversation(id)
  syncSidebarWithViewport()
}

function renameConversation(conversation: ChatConversation) {
  conversationDialog.value = { type: 'rename', conversation }
  renameDraft.value = conversation.title.slice(0, 20)
  openMenuId.value = null
  void nextTick(() => {
    renameInput.value?.focus()
    renameInput.value?.select()
  })
}

function deleteConversation(conversation: ChatConversation) {
  conversationDialog.value = { type: 'delete', conversation }
  openMenuId.value = null
}

function closeConversationDialog() {
  conversationDialog.value = null
  renameDraft.value = ''
}

function confirmRename() {
  const dialog = conversationDialog.value
  const title = renameDraft.value.trim()
  if (!dialog || dialog.type !== 'rename' || !title) return
  chatStore.renameConversation(dialog.conversation.id, title)
  closeConversationDialog()
}

function confirmDelete() {
  const dialog = conversationDialog.value
  if (!dialog || dialog.type !== 'delete') return
  if (activeConversation.value?.id === dialog.conversation.id) {
    speech.cancel()
    stopGeneration()
  }
  chatStore.deleteConversation(dialog.conversation.id)
  closeConversationDialog()
}

function toggleMenu(id: string) {
  openMenuId.value = openMenuId.value === id ? null : id
}

function togglePinned(id: string) {
  chatStore.togglePinned(id)
  openMenuId.value = null
}

function toggleArchived(conversation: ChatConversation) {
  chatStore.toggleArchived(conversation.id)
  openMenuId.value = null
  if (conversation.archived) archiveOpen.value = true
}

function toggleSearch() {
  searchOpen.value = !searchOpen.value
  if (!searchOpen.value) historyQuery.value = ''
}

function selectMode(mode: ChatMode) {
  selectedMode.value = mode
  if (activeConversation.value) chatStore.setConversationMode(activeConversation.value.id, mode)
  // 选到「方案定制」时直接打开填写抽屉（不再额外弹出提示条）
  if (mode === '方案定制') customPlanOpen.value = true
}

async function submitCustomPlan(details: PlanCustomization) {
  selectedMode.value = '方案定制'
  customPlanOpen.value = false
  await sendQuestion(formatPlanCustomization(details), {
    location: details.location,
    title: details.problemDescription,
  })
}

function toggleSidebarFromHeader() {
  sidebarOpen.value = !sidebarOpen.value
}

function closeVoiceSettings() {
  voiceSettingsOpen.value = false
  voiceListOpen.value = false
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && voiceSettingsOpen.value) closeVoiceSettings()
  if (event.key === 'Escape' && conversationDialog.value) closeConversationDialog()
  if (event.key === 'Escape' && searchOpen.value && !historyQuery.value) searchOpen.value = false
  // Ctrl+J / Cmd+J：开启新的对话（与侧栏按钮上的快捷键提示一致）
  if ((event.ctrlKey || event.metaKey) && (event.key === 'j' || event.key === 'J')) {
    event.preventDefault()
    startNewConversation()
    if (!sidebarOpen.value) sidebarOpen.value = true
  }
}

function handleComposerEnter(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    event.shiftKey ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey
  )
    return
  event.preventDefault()
  void sendQuestion()
}

onMounted(() => {
  window.addEventListener('yxt:toggle-chat-sidebar', toggleSidebarFromHeader)
  window.addEventListener('keydown', handleWindowKeydown)
  window.addEventListener('pointermove', onSidebarResize)
  window.addEventListener('pointerup', endSidebarResize)
  window.addEventListener('resize', syncSidebarWithViewport)
  document.addEventListener('click', onCiteClick)
  // 首次进入本标签页时，宽屏默认展开会话列表（之后尊重用户手动开关）
  try {
    if (!window.sessionStorage.getItem('yxt:chat-sidebar-bootstrapped')) {
      window.sessionStorage.setItem('yxt:chat-sidebar-bootstrapped', '1')
      if (isWideViewport()) sidebarOpen.value = true
    }
  } catch {
    /* Storage is optional. */
  }
  syncSidebarWithViewport()
})

onBeforeUnmount(() => {
  speech.cancel()
  speechOutput.stop()
  window.removeEventListener('yxt:toggle-chat-sidebar', toggleSidebarFromHeader)
  window.removeEventListener('keydown', handleWindowKeydown)
  window.removeEventListener('pointermove', onSidebarResize)
  window.removeEventListener('pointerup', endSidebarResize)
  window.removeEventListener('resize', syncSidebarWithViewport)
  document.removeEventListener('click', onCiteClick)
  requestController?.abort()
})
</script>

<template>
  <section
    class="chat-page"
    :class="{ 'chat-page--sidebar': sidebarOpen, 'chat-page--resizing': sidebarResizing }"
    :style="{ '--chat-sidebar-w': `${sidebarWidth}px` }"
    @click="closeFlyouts"
  >
    <button
      v-if="sidebarOpen"
      class="chat-backdrop"
      type="button"
      aria-label="关闭会话列表"
      @click="closeSidebarByUser"
    />

    <aside v-if="sidebarOpen" class="chat-sidebar" aria-label="历史会话" @click.stop>
      <div
        class="chat-sidebar__resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整会话列表宽度"
        @pointerdown="startSidebarResize"
      />
      <div class="chat-sidebar__head">
        <div class="chat-sidebar__head-actions">
          <button
            class="chat-icon-button"
            type="button"
            :aria-label="searchOpen ? '关闭会话搜索' : '搜索会话'"
            :aria-expanded="searchOpen"
            @click="toggleSearch"
          >
            <Search :size="18" />
          </button>
          <button
            class="chat-icon-button"
            type="button"
            aria-label="导入对话记录"
            title="导入 .md / .json 会话，导入后可继续追问"
            @click="importInput?.click()"
          >
            <Import :size="18" />
          </button>
          <button
            class="chat-icon-button"
            type="button"
            aria-label="打开文件库"
            title="我的文件库"
            @click="openLibrary"
          >
            <FolderOpen :size="18" />
          </button>
        </div>
      </div>

      <div v-if="searchOpen" class="sidebar-search">
        <Search :size="15" class="sidebar-search__icon" aria-hidden="true" />
        <input
          v-model="historyQuery"
          type="search"
          placeholder="搜索会话标题或模式"
          aria-label="搜索会话"
        />
        <button
          v-if="historyQuery"
          type="button"
          class="sidebar-search__clear"
          aria-label="清空搜索"
          @click="historyQuery = ''"
        >
          <X :size="14" />
        </button>
      </div>

      <input
        ref="importInput"
        class="chat-file-input"
        type="file"
        accept=".md,.markdown,.txt,.json"
        aria-label="选择要导入的对话文件"
        @change="selectImportFile"
      />
      <button class="new-chat-button" type="button" @click="startNewConversation">
        <Plus :size="18" />开启新的对话
      </button>

      <div v-if="newChatPickerOpen" class="new-chat-picker">
        <button type="button" @click="beginNewConversation(null)">
          <Inbox :size="15" />不放入项目
        </button>
        <button
          v-for="project in chatStore.projects"
          :key="project.id"
          type="button"
          @click="beginNewConversation(project.id)"
        >
          <Folder :size="15" />{{ project.name }}
        </button>
        <div class="new-chat-picker__create">
          <input
            v-if="creatingProject"
            v-model="projectDraft"
            type="text"
            maxlength="40"
            placeholder="项目名称，回车创建"
            @keyup.enter="submitCreateProject"
            @blur="creatingProject = false"
          />
          <button v-else type="button" @click="creatingProject = true">
            <Plus :size="15" />新建项目
          </button>
        </div>
      </div>

      <div v-if="projectGroups.length" class="history-projects">
        <section
          v-for="group in projectGroups"
          :key="group.project.id"
          class="history-group history-group--project"
        >
          <div
            class="project-head"
            :class="{ 'project-head--active': activeProjectId === group.project.id }"
          >
            <button
              v-if="renamingProjectId !== group.project.id"
              class="project-toggle"
              type="button"
              :aria-expanded="!collapsedProjects.includes(group.project.id)"
              @click="toggleProjectOpen(group.project.id)"
            >
              <ChevronDown v-if="!collapsedProjects.includes(group.project.id)" :size="14" />
              <ChevronRight v-else :size="14" />
              <Folder :size="14" />
              <span>{{ group.project.name }}</span>
            </button>
            <input
              v-else
              v-model="projectDraft"
              class="project-rename"
              type="text"
              maxlength="40"
              @keyup.enter="submitRenameProject"
              @blur="submitRenameProject"
            />
            <button
              class="project-add"
              type="button"
              :aria-label="`在${group.project.name}里开启新对话`"
              @click.stop="beginNewConversation(group.project.id)"
            >
              <Plus :size="15" />
            </button>
            <button
              class="history-more"
              type="button"
              :aria-label="`${group.project.name}的更多操作`"
              @click.stop="toggleProjectMenu(group.project.id)"
            >
              <MoreHorizontal :size="16" />
            </button>
            <div v-if="projectMenuId === group.project.id" class="history-menu">
              <button type="button" @click="startRenameProject(group.project)">
                <Pencil :size="16" />重命名
              </button>
              <button
                class="history-menu__danger"
                type="button"
                @click="removeProject(group.project)"
              >
                <Trash2 :size="16" />删除项目
              </button>
            </div>
          </div>

          <template v-if="!collapsedProjects.includes(group.project.id)">
            <div
              v-for="conversation in group.items"
              :key="conversation.id"
              class="history-row"
              :class="{ 'history-row--active': activeConversation?.id === conversation.id }"
            >
              <button class="history-item" type="button" @click="openConversation(conversation.id)">
                <span>{{ conversation.title }}</span
                ><small>{{ conversation.mode }}</small>
              </button>
              <button
                class="history-more"
                type="button"
                :aria-label="`${conversation.title}的更多操作`"
                @click.stop="toggleMenu(conversation.id)"
              >
                <MoreHorizontal :size="18" />
              </button>
              <div v-if="openMenuId === conversation.id" class="history-menu">
                <button type="button" @click="togglePinned(conversation.id)">
                  <PinOff v-if="conversation.pinned" :size="16" /><Pin v-else :size="16" />{{
                    conversation.pinned ? '取消置顶' : '置顶'
                  }}
                </button>
                <button type="button" @click="renameConversation(conversation)">
                  <Pencil :size="16" />重命名
                </button>
                <button type="button" @click="exportConversation(conversation)">
                  <Download :size="16" />导出
                </button>
                <button type="button" @click="toggleArchived(conversation)">
                  <ArchiveRestore v-if="conversation.archived" :size="16" /><Archive
                    v-else
                    :size="16"
                  />{{ conversation.archived ? '移出归档' : '归档' }}
                </button>
                <button
                  type="button"
                  @click="chatStore.setConversationProject(conversation.id, null)"
                >
                  <FolderOpen :size="16" />移出项目
                </button>
                <button
                  class="history-menu__danger"
                  type="button"
                  @click="deleteConversation(conversation)"
                >
                  <Trash2 :size="16" />删除
                </button>
              </div>
            </div>
            <p v-if="!group.items.length" class="project-empty">项目内还没有对话</p>
          </template>
        </section>
      </div>

      <div v-if="historyGroups.length" class="history-groups">
        <section v-for="group in historyGroups" :key="group.label" class="history-group">
          <h2 :class="{ 'history-group__title--active': activeLooseGroupLabel === group.label }">
            {{ group.label }}
          </h2>
          <div
            v-for="conversation in group.items"
            :key="conversation.id"
            class="history-row"
            :class="{
              'history-row--active': activeConversation?.id === conversation.id,
            }"
          >
            <button class="history-item" type="button" @click="openConversation(conversation.id)">
              <span>{{ conversation.title }}</span
              ><small>{{ conversation.mode }}</small>
            </button>
            <button
              class="history-more"
              type="button"
              :aria-label="`${conversation.title}的更多操作`"
              @click.stop="toggleMenu(conversation.id)"
            >
              <MoreHorizontal :size="18" />
            </button>
            <div v-if="openMenuId === conversation.id" class="history-menu">
              <button type="button" @click="togglePinned(conversation.id)">
                <PinOff v-if="conversation.pinned" :size="16" /><Pin v-else :size="16" />{{
                  conversation.pinned ? '取消置顶' : '置顶'
                }}
              </button>
              <button type="button" @click="renameConversation(conversation)">
                <Pencil :size="16" />重命名
              </button>
              <button type="button" @click="exportConversation(conversation)">
                <Download :size="16" />导出
              </button>
              <button type="button" @click="toggleArchived(conversation)">
                <ArchiveRestore v-if="conversation.archived" :size="16" /><Archive
                  v-else
                  :size="16"
                />{{ conversation.archived ? '移出归档' : '归档' }}
              </button>
              <button
                class="history-menu__danger"
                type="button"
                @click="deleteConversation(conversation)"
              >
                <Trash2 :size="16" />删除
              </button>
            </div>
          </div>
        </section>
      </div>

      <section v-if="archivedConversations.length" class="history-archive">
        <button
          class="history-archive__toggle"
          type="button"
          :aria-expanded="archiveOpen"
          @click="archiveOpen = !archiveOpen"
        >
          <ChevronDown v-if="archiveOpen" :size="15" /><ChevronRight v-else :size="15" />
          <span>已归档</span>
          <small>{{ archivedConversations.length }}</small>
        </button>
        <div v-if="archiveOpen" class="history-groups history-groups--archive">
          <div
            v-for="conversation in archivedConversations"
            :key="conversation.id"
            class="history-row"
            :class="{
              'history-row--active': activeConversation?.id === conversation.id,
            }"
          >
            <button class="history-item" type="button" @click="openConversation(conversation.id)">
              <span>{{ conversation.title }}</span
              ><small>{{ conversation.mode }}</small>
            </button>
            <button
              class="history-more"
              type="button"
              :aria-label="`${conversation.title}的更多操作`"
              @click.stop="toggleMenu(conversation.id)"
            >
              <MoreHorizontal :size="18" />
            </button>
            <div v-if="openMenuId === conversation.id" class="history-menu">
              <button type="button" @click="toggleArchived(conversation)">
                <ArchiveRestore :size="16" />移出归档
              </button>
              <button type="button" @click="renameConversation(conversation)">
                <Pencil :size="16" />重命名
              </button>
              <button type="button" @click="exportConversation(conversation)">
                <Download :size="16" />导出
              </button>
              <button
                class="history-menu__danger"
                type="button"
                @click="deleteConversation(conversation)"
              >
                <Trash2 :size="16" />删除
              </button>
            </div>
          </div>
        </div>
      </section>

      <div v-if="!historyGroups.length && !archivedConversations.length" class="history-empty">
        <template v-if="searching">
          <Search :size="26" /><span>没有匹配的会话，换个关键词试试。</span>
        </template>
        <template v-else>
          <History :size="26" /><span>发送第一条消息后，会话将保存在当前浏览器。</span>
        </template>
      </div>
    </aside>

    <div class="chat-workspace" :class="{ 'chat-workspace--welcome': !hasConversation }">
      <div v-if="!hasConversation" class="chat-welcome">
        <h1>亿心通</h1>
        <p class="welcome-copy">人民至上，同心慧治</p>
        <p v-if="pendingProjectName" class="welcome-project">
          <Folder :size="14" />新对话将保存到「{{ pendingProjectName }}」
        </p>
      </div>

      <div v-else ref="chatScroll" class="chat-messages" aria-live="polite" @scroll="onChatScroll">
        <article
          v-for="message in messages"
          :key="message.id"
          class="chat-message"
          :class="`chat-message--${message.role}`"
        >
          <div v-if="message.role === 'assistant'" class="assistant-avatar" aria-hidden="true">
            <img :src="logoLight" alt="" />
          </div>
          <div class="message-stack">
            <div
              class="message-bubble"
              :class="{ 'message-bubble--error': message.status === 'error' }"
            >
            <strong v-if="message.role === 'assistant'" class="assistant-label">亿心通 · 社区工作智能体</strong>
            <div
              v-if="message.tools?.length"
              class="tool-trail"
              :class="{ 'is-open': isToolsOpen(message) }"
              aria-label="工具调用轨迹"
            >
              <button
                class="tool-trail__toggle"
                type="button"
                :aria-expanded="isToolsOpen(message)"
                @click="toggleTools(message)"
              >
                <Wrench :size="11" aria-hidden="true" />
                <span class="tool-trail__label">{{ runningToolLabel(message) }}</span>
                <span
                  v-if="message.tools.some((item) => isToolRunning(item, message))"
                  class="tool-chip__dot"
                  aria-hidden="true"
                />
                <ChevronDown :size="12" class="tool-trail__arrow" aria-hidden="true" />
              </button>
              <div v-if="isToolsOpen(message)" class="tool-trail__list">
                <component
                  :is="!isToolRunning(tool, message) && tool.refs?.length ? 'button' : 'span'"
                  v-for="(tool, index) in message.tools"
                  :key="`${tool.name}-${index}`"
                  class="tool-chip"
                  :class="{
                    'tool-chip--running': isToolRunning(tool, message),
                    'tool-chip--link': !isToolRunning(tool, message) && !!tool.refs?.length,
                  }"
                  :type="!isToolRunning(tool, message) && tool.refs?.length ? 'button' : undefined"
                  :title="
                    !isToolRunning(tool, message) && tool.refs?.length
                      ? '查看引用原文'
                      : undefined
                  "
                  @click="
                    !isToolRunning(tool, message) && tool.refs?.length
                      ? openRef(tool.refs[0])
                      : undefined
                  "
                >
                  <template v-if="isToolRunning(tool, message)">调用{{ tool.label }}</template>
                  <template v-else>{{ tool.summary || tool.label }}</template>
                  <span
                    v-if="isToolRunning(tool, message)"
                    class="tool-chip__dot"
                    aria-hidden="true"
                  />
                  <ExternalLink
                    v-else-if="tool.refs?.length"
                    :size="10"
                    class="tool-chip__jump"
                    aria-hidden="true"
                  />
                </component>
              </div>
            </div>
            <p
              v-if="
                message.role === 'assistant' &&
                message.id === streamingMessageId &&
                progressMessage
              "
              class="thinking-status"
              role="status"
              aria-live="polite"
            >
              <span class="thinking-dot" aria-hidden="true"></span>{{ progressMessage }}
            </p>
            <span v-if="message.status === 'sending' && !message.content" class="typing-indicator" aria-label="正在思考"
              ><i /><i /><i
            /></span>
            <p v-else-if="message.status === 'error'">
              {{ message.content || BUSY_MESSAGE }}
            </p>
            <MarkdownMessage v-else-if="message.role === 'assistant'" :source="message.content" />
            <p v-else>{{ message.content }}</p>
            <QuestionCard
              v-if="message.questions"
              :card="message.questions"
              :answers="answerMessageOf(message)?.answers"
              :readonly="Boolean(answerMessageOf(message))"
              :disabled="isResponding"
              @submit="(answers) => submitAnswers(message, answers)"
            />
            <p v-if="visionNotice(message)" class="vision-notice">{{ visionNotice(message) }}</p>
            <div v-if="message.role === 'user' && message.attachmentDetails?.length" class="sent-attachments">
              <span v-for="attachment in message.attachmentDetails" :key="attachment.id" class="sent-attachment">
                <FileUp :size="14" />{{ attachment.filename }}（{{ Math.ceil(attachment.size / 1024) }} KB）
              </span>
            </div>
            <div v-if="message.documents?.length" class="chat-documents">
              <div v-for="document in message.documents" :key="document.id" class="chat-document">
                <button
                  class="chat-document__open"
                  type="button"
                  :title="`预览 ${document.filename}`"
                  @click="openDocument(document)"
                >
                  <span class="chat-document__icon" aria-hidden="true">
                    <component :is="documentIcon(document)" :size="17" />
                  </span>
                  <span class="chat-document__body">
                    <strong>{{ document.filename }}</strong>
                    <small>
                      {{ documentKindLabel(document)
                      }}<span v-if="formatDocumentSize(document.size)">
                        · {{ formatDocumentSize(document.size) }}</span
                      >
                      · 点击预览
                    </small>
                  </span>
                </button>
                <a
                  class="chat-document__download"
                  :href="documentUrl(document.id)"
                  :download="document.filename"
                >
                  下载
                </a>
              </div>
            </div>
            <button
              v-if="message.role === 'assistant' && (message.status === 'stopped' || (message.status === 'error' && message.content === '服务暂时不可用，请稍后重试。'))"
              class="retry-button"
              type="button"
              :disabled="isResponding"
              @click="retryMessage(message.id)"
            >
              <RefreshCw :size="14" />{{ message.status === 'error' ? '重试回答' : '重新生成' }}
            </button>
          </div>
            <div class="message-actions">
            <button
              class="message-action"
              type="button"
              :title="copiedMessageId === message.id ? '已复制' : '复制'"
              :aria-label="copiedMessageId === message.id ? '已复制' : '复制'"
              @click="copyMessage(message)"
            >
              <Check v-if="copiedMessageId === message.id" :size="13" />
              <Copy v-else :size="13" />
            </button>
            <button
              v-if="message.role === 'user' && message.id === lastUserMessageId && canRetract"
              class="message-action"
              type="button"
              title="撤回这轮提问，输入内容回到输入框"
              aria-label="撤回这轮提问"
              @click="retractLastExchange()"
            >
              <Undo2 :size="13" />
            </button>
          </div>
          </div>
        </article>
      </div>

      <div
        class="chat-composer-wrap"
        :class="{
          'chat-composer-wrap--welcome': !hasConversation,
          'is-dragging': isDraggingFiles,
        }"
        @dragenter="onComposerDragEnter"
        @dragover="onComposerDragOver"
        @dragleave="onComposerDragLeave"
        @drop="onComposerDrop"
      >
        <div v-if="isDraggingFiles" class="chat-composer-drop" aria-live="polite">
          <FileUp :size="20" />
          <span>松开即可添加到本次提问</span>
        </div>
        <p v-if="transientNotice" class="chat-transient-notice" role="status">
          {{ transientNotice }}
        </p>
        <div v-if="isUploadingAttachment || attachments.length" class="chat-attachments" aria-live="polite">
          <span v-if="isUploadingAttachment">正在解析附件…</span>
          <span v-for="attachment in attachments" :key="attachment.id" class="chat-attachment">
            <Paperclip :size="13" />
            <span class="chat-attachment__name">{{ attachment.filename }}</span>
            <em>{{ Math.ceil(attachment.size / 1024) }} KB</em>
            <button type="button" :aria-label="`移除待发送附件 ${attachment.filename}`" :disabled="isResponding" @click="removeAttachment(attachment)">
              <X :size="15" />
            </button>
          </span>
        </div>
        <p v-if="attachmentError" class="attachment-error" role="alert">{{ attachmentError }}</p>
        <div class="chat-composer">
          <textarea
            v-model="draft"
            rows="2"
            maxlength="12000"
            :disabled="isResponding"
            :placeholder="
              isResponding ? '亿心通正在生成回复…' : '让我们一起探索环境治理问题解决方案……'
            "
            aria-label="对话内容"
            @keydown.enter="handleComposerEnter"
          />
          <p v-if="speech.interim.value" class="speech-status" role="status">
            识别中：{{ speech.interim.value }}
          </p>
          <p v-if="speech.error.value" class="speech-status speech-status--error" role="alert">
            {{ speech.error.value }}
          </p>
          <p v-if="speechOutput.error.value" class="speech-status speech-status--error" role="alert">
            {{ speechOutput.error.value }}
          </p>
          <div class="chat-composer__actions">
            <input
              ref="fileInput"
              class="chat-file-input"
              type="file"
              multiple
              accept=".txt,.md,.docx,.pdf,.csv,.xlsx,.png,.jpg,.jpeg,.webp"
              aria-label="选择聊天附件"
              @change="selectAttachments"
            />
            <div class="mode-picker" @click.stop>
              <button
                class="mode-picker__trigger"
                type="button"
                :disabled="isResponding"
                :aria-expanded="modeMenuOpen"
                aria-haspopup="menu"
                aria-label="选择对话模式"
                @click="modeMenuOpen = !modeMenuOpen"
              >
                <img :src="currentModeOption.asset" alt="" />{{ selectedMode }}
                <ChevronRight
                  class="mode-picker__chevron"
                  :class="{ 'mode-picker__chevron--open': modeMenuOpen }"
                  :size="12"
                />
              </button>
              <div v-if="modeMenuOpen" class="mode-picker__menu" role="menu">
                <button
                  v-for="option in modeOptions"
                  :key="option.mode"
                  type="button"
                  role="menuitem"
                  :title="option.description"
                  :class="{ 'mode-picker__item--active': selectedMode === option.mode }"
                  @click="chooseMode(option.mode)"
                >
                  <img :src="option.asset" alt="" />{{ option.mode }}
                </button>
              </div>
            </div>
            <div class="chat-composer__submit">
              <div class="speech-output-settings">
                <button
                  class="speech-output-button"
                  type="button"
                  :aria-label="speechOutput.enabled.value ? '关闭语音播报' : '开启语音播报'"
                  :aria-pressed="speechOutput.enabled.value"
                  :title="speechOutput.enabled.value ? '关闭语音播报' : '开启语音播报'"
                  @click="speechOutput.toggle()"
                >
                  <Volume2 v-if="speechOutput.enabled.value" :size="16" />
                  <VolumeX v-else :size="16" />
                </button>
                <button
                  class="speech-voice-settings-button"
                  type="button"
                  aria-label="选择播报人声"
                  title="选择播报人声"
                  :aria-expanded="voiceSettingsOpen"
                  @click="voiceSettingsOpen = !voiceSettingsOpen"
                >
                  <span class="speech-voice-settings-triangle" aria-hidden="true"></span>
                </button>
              </div>
              <button
                class="attachment-button"
                type="button"
                :disabled="isResponding || isUploadingAttachment"
                aria-label="上传参考附件"
                title="上传参考附件"
                @click="fileInput?.click()"
              >
                <FileUp :size="16" />
              </button>
              <button
                class="speech-button"
                :class="{
                  'speech-button--listening': speech.listening.value,
                  'speech-button--pressing': voicePressing,
                }"
                type="button"
                :disabled="isResponding"
                :aria-label="speech.listening.value ? '松开结束语音输入' : '按住说话'"
                :aria-pressed="speech.listening.value"
                :title="speech.listening.value ? '松开结束语音输入' : '按住说话'"
                @pointerdown.prevent="beginVoiceInput"
                @pointerup="endVoiceInput"
                @pointercancel="endVoiceInput"
                @pointerleave="endVoiceInput"
                @keydown.enter.prevent="beginVoiceInput"
                @keydown.space.prevent="beginVoiceInput"
                @keyup.enter="endVoiceInput"
                @keyup.space="endVoiceInput"
                @contextmenu.prevent
              >
                <Mic :size="16" />
              </button>
              <button
                v-if="isResponding"
                class="send-button send-button--stop"
                type="button"
                @click="stopGeneration"
              >
                <Square :size="12" fill="currentColor" />停止
              </button>
              <button
                v-else
                class="send-button"
                type="button"
                :disabled="(!draft.trim() && !attachments.length) || isUploadingAttachment"
                @click="sendQuestion()"
              >
                立即发送
              </button>
            </div>
          </div>
        </div>
        <p v-if="hasConversation" class="chat-disclaimer">
          <AlertCircle :size="13" />
          <span>AI 内容可能存在偏差，涉及政策、法律或紧急事项时请核对权威来源。</span>
        </p>
      </div>
    </div>

    <Teleport to="body">
      <div v-if="libraryOpen" class="document-library" @click.self="libraryOpen = false">
        <div class="document-library__panel" role="dialog" aria-modal="true" aria-label="我的文件库">
          <header class="document-library__head">
            <h2>我的文件库</h2>
            <button
              class="panel-close"
              type="button"
              aria-label="关闭文件库"
              @click="libraryOpen = false"
            >
              <X :size="18" />
            </button>
          </header>
          <div class="document-library__body">
            <div class="library-toolbar">
              <label class="library-search">
                <Search :size="15" aria-hidden="true" />
                <input
                  v-model="libraryQuery"
                  type="search"
                  placeholder="搜索文件名…"
                  aria-label="搜索文件"
                />
              </label>
              <div class="library-filters" role="group" aria-label="按类型筛选">
                <button
                  v-for="filter in libraryFilters"
                  :key="filter.value"
                  type="button"
                  :class="{ 'library-filter--active': libraryFilter === filter.value }"
                  @click="libraryFilter = filter.value"
                >
                  {{ filter.label }}
                </button>
              </div>
              <span class="library-count">{{ filteredLibraryDocuments.length }} 个文件</span>
            </div>
            <p v-if="libraryLoading" class="document-library__empty">正在加载…</p>
            <p v-else-if="!libraryDocuments.length" class="document-library__empty">
              还没有生成过文档。在对话里让智能体整理成 Word / Excel / PDF 即可。
            </p>
            <p v-else-if="!filteredLibraryDocuments.length" class="document-library__empty">
              没有匹配的文件，换个关键词或类型试试。
            </p>
            <div v-else class="library-groups">
              <section v-for="group in libraryGroups" :key="group.id" class="library-group">
                <button
                  class="library-group__head"
                  type="button"
                  :aria-expanded="!collapsedLibraryGroups.includes(group.id)"
                  @click="toggleLibraryGroup(group.id)"
                >
                  <ChevronRight
                    :size="13"
                    class="library-group__chevron"
                    :class="{ 'is-open': !collapsedLibraryGroups.includes(group.id) }"
                    aria-hidden="true"
                  />
                  <span class="library-group__title">{{ group.title }}</span>
                  <span class="library-group__meta">{{ group.documents.length }} 个文档</span>
                  <span class="library-group__meta">{{ formatDocumentTime(group.latestAt) }}</span>
                </button>
                <div v-show="!collapsedLibraryGroups.includes(group.id)" class="library-table">
                  <div class="library-table__head">
                    <span>名称</span><span>类型</span><span>大小</span>
                    <button
                      class="library-sort"
                      type="button"
                      :title="librarySort === 'newest' ? '当前最新优先，点击改为最早优先' : '当前最早优先，点击改为最新优先'"
                      @click="toggleLibrarySort"
                    >
                      时间
                      <ArrowUpDown :size="11" aria-hidden="true" />
                      <span class="library-sort__order">{{ librarySort === 'newest' ? '↓' : '↑' }}</span>
                    </button>
                    <span>操作</span>
                  </div>
                  <div
                    v-for="document in group.documents"
                    :key="document.id"
                    class="library-row"
                  >
                    <button class="library-row__name" type="button" @click="openDocument(document)">
                      <span class="library-row__icon" aria-hidden="true">
                        <component :is="documentIcon(document)" :size="16" />
                      </span>
                      <strong>{{ document.filename }}</strong>
                    </button>
                    <span class="library-row__cell">{{ documentKindLabel(document) }}</span>
                    <span class="library-row__cell">{{ formatDocumentSize(document.size) || '—' }}</span>
                    <span class="library-row__cell">{{ formatDocumentTime(document.createdAt) || '—' }}</span>
                    <span class="library-row__actions">
                      <button type="button" @click="openDocument(document)">预览</button>
                      <a :href="documentUrl(document.id)" :download="document.filename">下载</a>
                    </span>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="documentPreview" class="document-modal" @click.self="closeDocumentPreview">
        <div class="document-modal__panel" role="dialog" aria-modal="true" :aria-label="documentPreview.filename">
          <header class="document-modal__head">
            <h2>{{ documentPreview.filename }}</h2>
            <div class="document-modal__actions">
              <a
                class="chat-document__download"
                :href="documentUrl(documentPreview.id)"
                :download="documentPreview.filename"
              >
                下载
              </a>
              <button
                class="panel-close"
                type="button"
                aria-label="关闭文档预览"
                @click="closeDocumentPreview"
              >
                <X :size="18" />
              </button>
            </div>
          </header>
          <div v-if="documentPreview.pdf" class="document-modal__pdf">
            <iframe
              :src="`${documentUrl(documentPreview.id)}/preview`"
              :title="documentPreview.filename"
            ></iframe>
            <p class="document-modal__hint">
              若上方预览为空白，说明当前浏览器未启用内置 PDF 查看器，请点击右上角「下载」后本地打开。
            </p>
          </div>
          <div v-else class="document-modal__body" v-html="documentPreview.html"></div>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="voiceSettingsOpen" class="speech-voice-backdrop" @click.self="closeVoiceSettings">
        <div class="speech-voice-menu" role="dialog" aria-modal="true" aria-label="播报人声设置">
          <button
            class="speech-voice-close"
            type="button"
            aria-label="关闭人声设置"
            @click="closeVoiceSettings"
          >
            <X :size="18" />
          </button>
          <header class="speech-voice-menu__head">
            <span class="speech-voice-menu__icon" aria-hidden="true"><Volume2 :size="18" /></span>
            <div>
              <h2>播报人声</h2>
              <p>选择回复朗读使用的声音，可先试听再确定。</p>
            </div>
          </header>
          <div class="speech-voice-field">
            <span>声音</span>
            <div class="voice-select" :class="{ 'voice-select--open': voiceListOpen }">
              <button
                class="voice-select__trigger"
                type="button"
                aria-haspopup="listbox"
                :aria-expanded="voiceListOpen"
                @click="voiceListOpen = !voiceListOpen"
              >
                <span>{{ currentVoiceLabel }}</span>
                <ChevronDown :size="14" />
              </button>
              <div v-if="voiceListOpen" class="voice-select__list" role="listbox">
                <button
                  v-for="choice in voiceChoices"
                  :key="choice.id || 'auto'"
                  type="button"
                  role="option"
                  :aria-selected="speechOutput.selectedVoiceId.value === choice.id"
                  :class="{
                    'voice-select__option--active':
                      speechOutput.selectedVoiceId.value === choice.id,
                  }"
                  @click="chooseVoice(choice.id)"
                >
                  <span>{{ choice.label }}</span>
                  <Check
                    v-if="speechOutput.selectedVoiceId.value === choice.id"
                    :size="14"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
          </div>
          <p v-if="!speechOutput.voices.value.length" class="speech-voice-hint">
            当前浏览器没有可用的中文声音。
          </p>
          <div class="speech-voice-menu__actions">
            <button
              class="speech-voice-button speech-voice-button--ghost"
              type="button"
              @click="speechOutput.preview()"
            >
              试听
            </button>
            <button
              class="speech-voice-button"
              type="button"
              aria-label="确定播报人声"
              @click="closeVoiceSettings"
            >
              确定
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <CustomPlanDrawer
      :open="customPlanOpen"
      :draft-key="activeConversation?.id || 'new'"
      :initial-location="defaultPlanLocation"
      @close="customPlanOpen = false"
      @submit="submitCustomPlan"
    />

    <Teleport to="body">
      <div
        v-if="conversationDialog"
        class="conversation-dialog-backdrop"
        @click.self="closeConversationDialog"
      >
        <form
          v-if="conversationDialog.type === 'rename'"
          class="conversation-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rename-dialog-title"
          @submit.prevent="confirmRename"
        >
          <button
            class="conversation-dialog__close"
            type="button"
            aria-label="关闭"
            @click="closeConversationDialog"
          >
            <X :size="20" />
          </button>
          <h2 id="rename-dialog-title">编辑对话名称</h2>
          <input
            ref="renameInput"
            v-model="renameDraft"
            maxlength="20"
            placeholder="最多输入20个字"
            aria-label="新的对话名称"
          />
          <div class="conversation-dialog__actions">
            <button type="button" @click="closeConversationDialog">取消</button>
            <button
              class="conversation-dialog__confirm"
              type="submit"
              :disabled="!renameDraft.trim()"
            >
              确定
            </button>
          </div>
        </form>

        <section
          v-else
          class="conversation-dialog conversation-dialog--delete"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
        >
          <button
            class="conversation-dialog__close"
            type="button"
            aria-label="关闭"
            @click="closeConversationDialog"
          >
            <X :size="20" />
          </button>
          <h2 id="delete-dialog-title">确定删除对话?</h2>
          <p>删除后，聊天记录将不可恢复。</p>
          <div class="conversation-dialog__actions">
            <button type="button" @click="closeConversationDialog">取消</button>
            <button class="conversation-dialog__confirm" type="button" @click="confirmDelete">
              确定
            </button>
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.chat-page {
  --chat-border: #e1e1e1;
  --chat-muted: #76727e;
  --chat-soft: #f6f4f4;
  --chat-soft-red: #fbf2f3;
  display: grid;
  width: 100%;
  height: calc(100dvh - var(--header-height));
  min-height: 620px;
  grid-template-columns: 1fr;
  overflow: hidden;
  background: #ffffff;
}
.chat-page--sidebar {
  grid-template-columns: var(--chat-sidebar-w, 300px) minmax(0, 1fr);
}
.chat-page--resizing {
  user-select: none;
  -webkit-user-select: none;
}
.chat-sidebar__resizer {
  position: absolute;
  z-index: 12;
  top: 0;
  right: 0;
  bottom: 0;
  width: 8px;
  cursor: col-resize;
  touch-action: none;
  background: transparent;
}
.chat-sidebar__resizer::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 1px;
  background: var(--chat-border);
  transition: background 0.15s ease, width 0.15s ease;
}
.chat-sidebar__resizer:hover::after,
.chat-page--resizing .chat-sidebar__resizer::after {
  width: 2px;
  background: #e3c3c9;
}
button,
textarea {
  font: inherit;
}
button {
  cursor: pointer;
}
.chat-sidebar {
  position: relative;
  z-index: 10;
  min-width: 0;
  overflow-y: auto;
  padding: 16px 12px;
  border-right: 0;
  background: #fff;
}
.chat-sidebar__head {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  padding: 0 2px 12px;
}
.chat-sidebar__head strong {
  overflow: hidden;
  font-size: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-sidebar__eyebrow,
.welcome-eyebrow {
  color: var(--color-brand);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 1.5px;
}
.chat-icon-button {
  display: inline-grid;
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  padding: 0;
  place-items: center;
  border: 1px solid var(--chat-border);
  border-radius: 4px;
  color: #514b4d;
  background: #fff;
}
.chat-icon-button:hover {
  border-color: var(--color-brand);
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.new-chat-button {
  display: flex;
  width: 100%;
  min-height: 38px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 14px;
  border: 1px solid var(--color-brand);
  border-radius: 4px;
  color: #fff;
  background: var(--color-brand);
  font-size: 13px;
  font-weight: 650;
}
.new-chat-button:hover {
  border-color: var(--color-brand-dark);
  background: var(--color-brand-dark);
}
/* 新建对话时选择项目 */
.new-chat-picker {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 8px 0 4px;
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 8px 20px rgba(42, 34, 38, 0.08);
}
.new-chat-picker button {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #4a4448;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.new-chat-picker button:hover {
  background: #fdf3f4;
  color: var(--color-brand);
}
.new-chat-picker__create {
  margin-top: 3px;
  padding-top: 5px;
  border-top: 1px solid #f2eef0;
}
.new-chat-picker__create input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 9px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  font-size: 12.5px;
  outline: 0;
}
/* 项目（文件夹）分组：与对话条目同一套行样式，不做独立卡片 */
.history-projects {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 18px;
}
.history-group--project + .history-group--project {
  margin-top: 0;
}
.project-head {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0;
  padding: 1px 2px 1px 0;
  border-radius: 12px;
  transition: background 0.15s ease;
}
.project-head:hover,
.project-head:focus-within {
  background: var(--chat-soft-red);
}
/* 红边标记当前工作项目 */
.project-head--active {
  background: var(--chat-soft-red);
}
.project-head--active::before {
  position: absolute;
  top: 9px;
  bottom: 9px;
  left: -2px;
  width: 3px;
  border-radius: 3px;
  background: var(--color-brand);
  content: '';
}
.project-toggle {
  display: flex;
  min-height: 36px;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 6px;
  padding: 6px 6px 6px 10px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: #312d2e;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.project-toggle svg {
  flex: 0 0 auto;
  color: #918b8d;
}
.project-toggle span {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.project-head .history-more {
  position: static;
  flex: 0 0 26px;
  width: 26px;
  height: 26px;
  opacity: 1;
}
.project-add {
  display: grid;
  width: 26px;
  height: 26px;
  flex: 0 0 26px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #807a7c;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.project-add:hover,
.project-head .history-more:hover {
  background: rgba(146, 3, 3, 0.08);
  color: var(--color-brand);
}
.project-toggle:hover {
  background: transparent;
  color: var(--color-brand);
}
.project-rename {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--color-brand);
  border-radius: 7px;
  font-size: 12px;
  outline: 0;
}
.project-empty {
  margin: 0 0 4px 10px;
  color: #b3aaaf;
  font-size: 11.5px;
}
.history-groups {
  margin-top: 28px;
}
.history-group + .history-group {
  margin-top: 22px;
}
.history-group h2 {
  position: relative;
  margin: 0 8px 8px;
  color: #918b8d;
  font-size: 11px;
  font-weight: 600;
}
/* 未归类对话：红边挂在所在的时问分组标题上 */
.history-group__title--active {
  color: var(--color-brand);
}
.history-group__title--active::before {
  position: absolute;
  top: -1px;
  bottom: -1px;
  left: -9px;
  width: 3px;
  border-radius: 2px;
  background: var(--color-brand);
  content: '';
}
.history-row {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 4px;
}
.history-row:hover,
.history-row--active {
  background: var(--chat-soft-red);
}
.history-item {
  display: flex;
  min-width: 0;
  min-height: 52px;
  flex: 1;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 3px;
  padding: 8px 34px 8px 10px;
  border: 0;
  color: #312d2e;
  background: transparent;
  text-align: left;
}
.history-item span {
  width: 100%;
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.history-item small {
  color: #969092;
  font-size: 10px;
}
.history-more {
  position: absolute;
  right: 5px;
  display: grid;
  width: 29px;
  height: 29px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 3px;
  color: #696365;
  background: transparent;
  opacity: 0;
}
.history-row:hover .history-more,
.history-row:focus-within .history-more,
.history-row--active .history-more {
  opacity: 1;
}
.history-more:hover {
  color: var(--color-brand);
  background: #f1e2e4;
}
.history-menu {
  position: absolute;
  z-index: 12;
  top: calc(100% - 2px);
  right: 4px;
  width: 148px;
  padding: 7px;
  border: 1px solid var(--chat-border);
  border-radius: 4px;
  background: #fff;
  box-shadow: 0 12px 28px rgba(32, 24, 26, 0.12);
}
.history-menu button {
  display: flex;
  width: 100%;
  min-height: 38px;
  align-items: center;
  gap: 9px;
  padding: 0 10px;
  border: 0;
  border-radius: 3px;
  color: #393436;
  background: transparent;
  font-size: 13px;
}
.history-menu button:hover {
  background: #f4f1f2;
}
.history-menu .history-menu__danger {
  color: #a71a27;
}
.history-empty {
  display: flex;
  min-height: 260px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 30px;
  color: #9a9496;
  text-align: center;
  font-size: 12px;
  line-height: 1.7;
}
.chat-workspace {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  background-color: #ffffff;
  background-image: url('../../assets/figma/chat-bg.png');
  background-position: center;
  background-size: cover;
}
.chat-workspace--welcome {
  background-color: #ffffff;
}
.chat-toolbar {
  display: flex;
  min-height: 48px;
  flex: 0 0 48px;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  border-bottom: 1px solid var(--chat-border);
  background: rgba(255, 255, 255, 0.96);
}
.chat-toolbar__title {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;
}
.chat-toolbar__title strong {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-toolbar__title span {
  color: var(--chat-muted);
  font-size: 10px;
}
.toolbar-new-chat {
  display: inline-flex;
  min-height: 38px;
  align-items: center;
  gap: 6px;
  padding: 0 13px;
  border: 1px solid var(--chat-border);
  border-radius: 4px;
  color: #514b4d;
  background: #fff;
}
.toolbar-new-chat:hover {
  border-color: var(--color-brand);
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.chat-welcome {
  display: flex;
  width: min(920px, calc(100% - 48px));
  min-height: 210px;
  flex: 0 0 210px;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  margin: 0 auto;
  padding: 26px 0 28px;
  text-align: center;
}
.welcome-mark,
.assistant-avatar {
  display: grid;
  place-items: center;
  color: #fff;
  background: var(--color-brand);
  font-family: 'Noto Serif SC', 'Songti SC', serif;
  font-weight: 700;
}
.chat-welcome h1 {
  max-width: 100%;
  margin: 0 0 2px;
  color: var(--color-brand);
  font-family: var(--serif);
  font-size: clamp(34px, 3.6vw, 50px);
  font-weight: 900;
  letter-spacing: 0.06em;
  line-height: 1.18;
}
.welcome-copy {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--serif);
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.1em;
  line-height: 1.5;
}
.welcome-project {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 14px 0 0;
  padding: 5px 12px;
  border-radius: 999px;
  background: #fdf3f4;
  color: var(--color-brand);
  font-size: 12px;
}
.mode-grid {
  display: grid;
  width: 100%;
  min-width: 0;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-top: 38px;
}
.mode-grid button {
  display: flex;
  min-width: 0;
  min-height: 92px;
  align-items: flex-start;
  gap: 12px;
  padding: 18px;
  border: 1px solid var(--chat-border);
  border-radius: 4px;
  color: #5a5355;
  background: #fff;
  text-align: left;
}
.mode-grid button:hover,
.mode-grid .mode-card--active {
  border-color: var(--color-brand);
  color: var(--color-brand);
  background: var(--chat-soft-red);
  box-shadow: 0 6px 18px rgba(93, 30, 36, 0.05);
}
.mode-grid button > span {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 7px;
}
.mode-grid strong {
  display: block;
  color: #332e30;
  font-size: 14px;
}
.mode-grid small {
  display: block;
  overflow-wrap: anywhere;
  color: #8a8486;
  font-size: 11px;
  line-height: 1.55;
}
.chat-messages {
  width: 100%;
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 24px 20px 16px;
  scrollbar-color: #d9d4d5 transparent;
  scrollbar-width: thin;
}
.chat-message {
  display: flex;
  width: min(920px, 100%);
  align-items: flex-start;
  gap: 8px;
  margin: 0 auto 24px;
}
.chat-message--user {
  justify-content: flex-end;
}
.assistant-avatar {
  position: relative;
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  border-radius: 50%;
  overflow: hidden;
  font-size: 13px;
}
.assistant-avatar img {
  position: absolute;
  top: 3px;
  left: 3px;
  width: auto;
  max-width: none;
  height: 24px;
  object-fit: contain;
}
/* 正文 + 操作按钮竖排：按钮始终在文字下方，有文档时排在文档下面 */
.message-stack {
  display: flex;
  min-width: 0;
  max-width: calc(100% - 38px);
  flex-direction: column;
  align-items: flex-start;
}
.chat-message--user .message-stack {
  max-width: 100%;
  align-items: flex-end;
}
.message-bubble {
  max-width: 680px;
  padding: 9px 13px;
  border: 1px solid var(--chat-border);
  border-radius: 4px;
  color: #302b2d;
  background: #fff;
  font-size: 13px;
  line-height: 1.7;
}
.chat-message--assistant .message-bubble {
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
}
.chat-message--user .message-bubble {
  padding: 8px 16px;
  border: 0;
  border-radius: 16px 16px 0;
  color: #000;
  background: #f4f4f4;
}
.assistant-label {
  display: block;
  min-height: 30px;
  margin: 0;
  padding-top: 2px;
  color: #000;
  font-size: 13px;
  font-weight: 600;
  line-height: 22px;
}
.thinking-status {
  display: flex;
  min-height: 20px;
  align-items: center;
  gap: 7px;
  margin: 2px 0 6px;
  overflow: hidden;
  color: var(--chat-muted);
  font-size: 12px;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 进行中的脉冲点：避免文字静止时看起来像卡住 */
.thinking-dot {
  width: 7px;
  height: 7px;
  flex: 0 0 7px;
  border-radius: 50%;
  background: var(--color-brand);
  animation: thinking-pulse 1.1s ease-in-out infinite;
}
@keyframes thinking-pulse {
  0%,
  100% {
    opacity: 0.25;
    transform: scale(0.8);
  }
  50% {
    opacity: 1;
    transform: scale(1.15);
  }
}
/* 工具调用轨迹：默认折叠成一行，点开才显示每一步 */
.tool-trail {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  margin: 1px 0 4px;
}
.tool-trail__toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border: 1px solid var(--chat-border);
  border-radius: 999px;
  color: var(--chat-muted);
  background: #faf9f9;
  font-size: 11px;
  line-height: 16px;
}
.tool-trail__toggle:hover {
  border-color: #e6c6cb;
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.tool-trail__arrow {
  transition: transform 0.18s ease;
}
.tool-trail.is-open .tool-trail__arrow {
  transform: rotate(180deg);
}
.tool-trail__list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding-left: 2px;
}
.tool-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border: 1px solid var(--chat-border);
  border-radius: 999px;
  color: var(--chat-muted);
  background: #faf9f9;
  font-size: 11px;
  line-height: 16px;
}
.tool-chip--link {
  cursor: pointer;
  font-family: inherit;
}
.tool-chip--link:hover {
  border-color: #e6c6cb;
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.tool-chip__jump {
  opacity: 0.55;
}
.tool-chip--link:hover .tool-chip__jump {
  opacity: 1;
}
/* 正文里的资料引用角标：[[case:ID]] 渲染成这里 */
.chat-markdown :deep(.chat-cite) {
  margin-left: 3px;
  padding: 0 5px;
  border-radius: 5px;
  background: var(--chat-soft-red);
  color: var(--color-brand);
  font-size: 11px;
  text-decoration: none;
  white-space: nowrap;
}
.chat-markdown :deep(.chat-cite:hover) {
  text-decoration: underline;
}
.tool-chip--running {
  border-color: var(--color-brand);
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.tool-chip__summary {
  padding-left: 2px;
  border-left: 1px solid currentColor;
  margin-left: 2px;
  color: var(--chat-muted);
}
.tool-chip__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  animation: thinking-pulse 1.1s ease-in-out infinite;
}
.chat-markdown {
  margin-top: 10px;
  overflow-wrap: anywhere;
  line-height: 22px;
  white-space: normal;
}
.chat-markdown :deep(p) { margin: 0 0 8px; }
.chat-markdown :deep(p:last-child) { margin-bottom: 0; }
.chat-markdown :deep(h1),
.chat-markdown :deep(h2),
.chat-markdown :deep(h3),
.chat-markdown :deep(h4) { margin: 12px 0 6px; line-height: 1.4; }
.chat-markdown :deep(ul),
.chat-markdown :deep(ol) { margin: 6px 0 8px; padding-left: 20px; }
.chat-markdown :deep(blockquote) { margin: 10px 0; padding-left: 12px; border-left: 3px solid var(--chat-border); color: var(--chat-muted); }
.chat-markdown :deep(pre) { overflow-x: auto; margin: 8px 0; padding: 10px; border-radius: 5px; background: #f5f3f3; line-height: 1.45; }
.chat-markdown :deep(code) { padding: 2px 4px; border-radius: 3px; background: #f2eeee; font-family: ui-monospace, monospace; }
.chat-markdown :deep(pre code) { padding: 0; background: transparent; }
.chat-markdown :deep(table) { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; }
.chat-markdown :deep(th),
.chat-markdown :deep(td) { padding: 4px 8px; border: 1px solid var(--chat-border); text-align: left; }
.chat-markdown :deep(img) { max-width: 100%; height: auto; }
.chat-markdown :deep(a) { color: var(--color-brand); text-decoration: underline; }
.message-bubble strong,
.message-bubble small {
  display: block;
  margin-bottom: 4px;
  color: #000;
  font-size: 13px;
  font-weight: 600;
}
.chat-message--assistant .message-bubble strong {
  min-height: 30px;
  margin: 0;
  padding-top: 2px;
  line-height: 22px;
}
/* Markdown正文使用独立容器，避免套用助手名称样式。 */
.chat-message--assistant .message-bubble > .assistant-label {
  margin-bottom: 0;
}
.message-bubble p {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.chat-message--assistant .message-bubble > p:not(.thinking-status) {
  margin-top: 10px;
  line-height: 22px;
}
.message-bubble--error {
  padding: 13px 15px;
  border: 1px solid #f0cfd2;
  border-radius: 4px;
  color: #991826;
  background: #fff7f7;
}
.typing-indicator {
  display: inline-flex;
  gap: 5px;
  padding: 10px 0;
}
.typing-indicator i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #a8a1a3;
  animation: typing-dot 1s infinite ease-in-out;
}
.typing-indicator i:nth-child(2) {
  animation-delay: 140ms;
}
.typing-indicator i:nth-child(3) {
  animation-delay: 280ms;
}
@keyframes typing-dot {
  0%,
  60%,
  100% {
    transform: translateY(0);
    opacity: 0.45;
  }
  30% {
    transform: translateY(-3px);
    opacity: 1;
  }
}
.retry-button {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: 6px;
  margin-top: 9px;
  padding: 0 9px;
  border: 1px solid currentColor;
  border-radius: 3px;
  color: inherit;
  background: transparent;
  font-size: 11px;
}
/* AI 生成的文档卡片 */
.chat-documents {
  display: grid;
  gap: 8px;
  margin-top: 14px;
}
.chat-document {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--chat-border);
  border-radius: 12px;
  background: #fff;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}
.chat-document:hover {
  border-color: var(--color-brand);
  box-shadow: 0 6px 18px rgba(32, 24, 26, 0.08);
}
.chat-document__open {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
  align-items: center;
  gap: 10px;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
}
.chat-document__icon {
  display: grid;
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  place-items: center;
  border-radius: 10px;
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.chat-document__body {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}
.chat-document__body strong {
  overflow: hidden;
  color: var(--color-ink);
  font-size: 13px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-document__body small {
  color: var(--chat-muted);
  font-size: 11px;
}
.chat-document__download {
  flex: 0 0 auto;
  padding: 7px 14px;
  border-radius: 999px;
  color: #fff;
  background: var(--color-brand);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
.chat-document__download:hover {
  background: var(--color-brand-dark);
}
/* 弹窗通用关闭按钮（不绝对定位，避免与右侧按钮重叠） */
.panel-close {
  display: grid;
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: var(--chat-muted);
  background: transparent;
}
.panel-close:hover {
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
/* 个人文件库 */
.document-library {
  position: fixed;
  z-index: 118;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(32, 24, 26, 0.42);
  backdrop-filter: blur(3px);
}
.document-library__panel {
  display: flex;
  width: min(1000px, 100%);
  max-height: calc(100dvh - 48px);
  flex-direction: column;
  overflow: hidden;
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 30px 70px rgba(32, 24, 26, 0.28);
  animation: voice-menu-in 0.18s ease both;
}
.document-library__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--chat-border);
}
.document-library__head h2 {
  margin: 0;
  color: var(--color-ink);
  font-size: 15px;
  font-weight: 700;
}
.document-library__body {
  padding: 14px 18px 22px;
  overflow-y: auto;
}
.document-library__empty {
  margin: 28px 0;
  color: var(--chat-muted);
  font-size: 13px;
  text-align: center;
}
/* 文件管理器式工具条：搜索 + 类型筛选 + 计数 */
.library-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.library-search {
  display: flex;
  min-height: 38px;
  flex: 1 1 220px;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
  border: 1px solid var(--chat-border);
  border-radius: 999px;
  color: var(--chat-muted);
  background: #faf9f9;
}
.library-search:focus-within {
  border-color: var(--color-brand);
  background: #fff;
  box-shadow: 0 0 0 3px var(--chat-soft-red);
}
.library-search input {
  min-width: 0;
  flex: 1 1 auto;
  padding: 0;
  border: 0;
  outline: none;
  color: var(--color-ink);
  background: transparent;
  font-size: 13px;
  line-height: 20px;
}
.library-filters {
  display: flex;
  gap: 6px;
}
.library-filters button {
  padding: 6px 13px;
  border: 1px solid var(--chat-border);
  border-radius: 999px;
  color: var(--chat-muted);
  background: #fff;
  font-size: 12px;
}
.library-filters button:hover {
  border-color: var(--color-brand);
  color: var(--color-brand);
}
.library-filters .library-filter--active {
  border-color: var(--color-brand);
  color: var(--color-brand);
  background: var(--chat-soft-red);
  font-weight: 600;
}
.library-count {
  margin-left: auto;
  color: var(--chat-muted);
  font-size: 12px;
}
/* 二级目录：对话（一级）→ 文档（二级） */
.library-groups {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.library-group {
  border: 1px solid var(--chat-border);
  border-radius: 8px;
  background: #fff;
  overflow: hidden;
}
.library-group__head {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  border: 0;
  border-bottom: 1px solid transparent;
  background: #faf9f9;
  color: #312d2e;
  font-size: 13px;
  text-align: left;
}
.library-group__head[aria-expanded='true'] {
  border-bottom-color: var(--chat-border);
}
.library-group__head:hover {
  background: var(--chat-soft-red);
  color: var(--color-brand);
}
.library-group__chevron {
  flex: 0 0 auto;
  color: var(--chat-muted);
  transition: transform 0.18s ease;
}
.library-group__chevron.is-open {
  transform: rotate(90deg);
}
.library-group__title {
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.library-group__meta {
  flex: 0 0 auto;
  color: var(--chat-muted);
  font-size: 11px;
}
.library-group__meta:nth-last-child(2) {
  margin-left: auto;
}
.library-group .library-table {
  padding: 4px 10px 8px;
}
/* 竖列：名称 / 类型 / 大小 / 时间 / 操作 */
.library-table {
  display: grid;
  gap: 2px;
}
.library-table__head,
.library-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 84px 80px 104px 132px;
  align-items: center;
  gap: 10px;
}
.library-table__head {
  padding: 6px 10px;
  border-bottom: 1px solid var(--chat-border);
  color: var(--chat-muted);
  font-size: 11px;
  font-weight: 600;
}
.library-sort {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0;
  border: 0;
  color: var(--chat-muted);
  background: transparent;
  font-size: 11px;
  font-weight: 600;
  text-align: left;
}
.library-sort:hover {
  color: var(--color-brand);
}
.library-sort__order {
  font-size: 10px;
  line-height: 1;
}
.library-row {
  padding: 8px 10px;
  border-radius: 10px;
}
.library-row:hover {
  background: var(--chat-soft-red);
}
.library-row__name {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
}
.library-row__icon {
  display: grid;
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  place-items: center;
  border-radius: 9px;
  color: var(--color-brand);
  background: #fff;
  border: 1px solid var(--chat-border);
}
.library-row:hover .library-row__icon {
  border-color: var(--color-brand);
}
.library-row__name strong {
  overflow: hidden;
  color: var(--color-ink);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.library-row__cell {
  color: var(--chat-muted);
  font-size: 12px;
  white-space: nowrap;
}
.library-row__actions {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}
.library-row__actions button,
.library-row__actions a {
  padding: 5px 11px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  text-decoration: none;
}
.library-row__actions button {
  border: 1px solid var(--color-brand);
  color: var(--color-brand);
  background: #fff;
}
.library-row__actions button:hover {
  background: var(--chat-soft-red);
}
.library-row__actions a {
  border: 1px solid var(--color-brand);
  color: #fff;
  background: var(--color-brand);
}
.library-row__actions a:hover {
  border-color: var(--color-brand-dark);
  background: var(--color-brand-dark);
}
/* 文档预览弹窗 */
.document-modal {
  position: fixed;
  z-index: 120;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(32, 24, 26, 0.42);
  backdrop-filter: blur(3px);
}
.document-modal__panel {
  display: flex;
  width: min(860px, 100%);
  max-height: calc(100dvh - 48px);
  flex-direction: column;
  overflow: hidden;
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 30px 70px rgba(32, 24, 26, 0.28);
  animation: voice-menu-in 0.18s ease both;
}
.document-modal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--chat-border);
}
.document-modal__head h2 {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--color-ink);
  font-size: 15px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.document-modal__actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
}
.document-modal__body {
  padding: 26px 34px 34px;
  overflow-y: auto;
  color: #2f2b2d;
  font-size: 14px;
  line-height: 1.85;
}
.document-modal__pdf {
  flex: 1 1 auto;
  min-height: 0;
  background: #f5f4f4;
}
.document-modal__pdf iframe {
  display: block;
  width: 100%;
  height: min(78vh, 820px);
  border: 0;
}
.document-modal__hint {
  margin: 0;
  padding: 8px 18px;
  border-top: 1px solid var(--chat-border);
  color: var(--chat-muted);
  font-size: 11px;
  background: #fff;
}
.document-modal__body h1,
.document-modal__body h2,
.document-modal__body h3 {
  margin: 20px 0 10px;
  color: var(--color-ink);
  font-weight: 700;
}
.document-modal__body h1 {
  margin-top: 0;
  font-size: 20px;
}
.document-modal__body h2 {
  font-size: 17px;
}
.document-modal__body p {
  margin: 0 0 10px;
}
.document-modal__body ul,
.document-modal__body ol {
  margin: 0 0 12px;
  padding-left: 22px;
}
.document-modal__body li {
  margin-bottom: 6px;
}
/* 消息下方的复制 / 撤回：默认隐藏，悬停或键盘聚焦时出现 */
.chat-message {
  position: relative;
  padding-bottom: 4px;
}
.message-actions {
  display: flex;
  gap: 2px;
  height: 22px;
  margin-top: 2px;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.chat-message--user .message-actions {
  justify-content: flex-end;
}
.chat-message:hover .message-actions,
.message-actions:focus-within {
  opacity: 1;
}
.message-action {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  color: var(--chat-muted);
  background: transparent;
}
.message-action:hover {
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
@media (hover: none) {
  .message-actions {
    opacity: 1;
  }
}
.chat-composer-wrap {
  position: relative;
  width: min(920px, calc(100% - 48px));
  flex: 0 0 auto;
  margin: 0 auto;
  padding: 0 0 16px;
}
.chat-composer-wrap.is-dragging .chat-composer {
  border-color: var(--color-brand);
  box-shadow: 0 8px 24px rgba(111, 26, 35, 0.14);
}
.chat-composer-drop {
  position: absolute;
  inset: -6px;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 2px dashed var(--color-brand);
  border-radius: 24px;
  background: rgba(251, 236, 238, 0.92);
  color: var(--color-brand);
  font-size: 14px;
  pointer-events: none;
}
.chat-composer-wrap--welcome {
  margin-top: 12px;
  margin-bottom: auto;
  padding-bottom: 0;
}
.chat-composer {
  overflow: hidden;
  border: 1px solid #e6e3e4;
  border-radius: 22px;
  background: #fff;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.06);
}
.chat-composer:focus-within {
  border-color: var(--color-brand);
  box-shadow: 0 8px 24px rgba(111, 26, 35, 0.1);
}
.chat-composer textarea {
  width: 100%;
  min-height: 66px;
  padding: 15px 18px 8px;
  resize: none;
  border: 0;
  outline: 0;
  color: #2c2829;
  background: transparent;
  line-height: 1.6;
}
.chat-composer textarea::placeholder {
  color: #a7a7aa;
  font-size: 14px;
  font-weight: 500;
}
.chat-composer-wrap--welcome .chat-composer {
  min-height: 128px;
  border-radius: 24px;
}
.chat-composer-wrap--welcome .chat-composer textarea {
  min-height: 70px;
  padding: 15px 20px 6px;
  font-size: 14px;
}
.chat-composer-wrap--welcome .chat-composer textarea::placeholder {
  font-size: 15px;
}
.chat-composer__actions {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 12px 10px;
}
.chat-file-input {
  display: none;
}
.attachment-button {
  display: grid;
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  place-items: center;
  border: 1px solid var(--chat-border);
  border-radius: 50%;
  color: var(--color-brand);
  background: #fff;
}
.attachment-button:hover { background: var(--chat-soft-red); }
.attachment-button:disabled { cursor: not-allowed; opacity: 0.45; }
.vision-notice {
  margin: 8px 0 0;
  color: #8a7d82;
  font-size: 12px;
  line-height: 1.6;
}
.sent-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.sent-attachment {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: 6px;
  background: #e8e5e5;
  font-size: 12px;
}
.chat-attachments {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  padding: 0 4px;
  font-size: 12px;
}
.chat-attachment {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 5px 6px 5px 10px;
  border-radius: 999px;
  background: #f7f2f3;
  color: #4a4448;
  font-size: 12px;
}
.chat-attachment__name {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-attachment em {
  color: #a99fa4;
  font-size: 11px;
  font-style: normal;
}
.chat-attachment button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  color: #a99fa4;
  background: transparent;
  cursor: pointer;
}
.chat-attachment button:hover {
  background: #f0dfe2;
  color: var(--color-brand);
}
.chat-attachment button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.attachment-error { margin: 0 16px 12px; color: #991826; font-size: 12px; }
/* 轻提示：不占布局高度变化过大，3.5 秒后自动消失 */
.chat-transient-notice {
  margin: 0 16px 8px;
  padding: 6px 12px;
  border: 1px solid #e8d3c8;
  border-radius: 10px;
  background: #fdf6f1;
  color: #7a4a2f;
  font-size: 12px;
  line-height: 1.6;
}
.attachment-note { margin: 0 16px 12px; color: var(--chat-muted); font-size: 11px; }
.chat-composer__submit {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}
.speech-button,
.speech-output-button {
  display: grid;
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  place-items: center;
  border: 1px solid var(--chat-border);
  border-radius: 50%;
  color: var(--color-brand);
  background: #fff;
}
/* 按住说话：按住时不要触发页面滚动、不要选中文字 */
.speech-button {
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.speech-button:hover,
.speech-button--listening,
.speech-output-button:hover,
.speech-output-button[aria-pressed='true'] {
  border-color: var(--color-brand);
  background: var(--chat-soft-red);
}
.speech-button--pressing {
  border-color: var(--color-brand);
  color: #fff;
  background: var(--color-brand);
  transform: scale(0.94);
}
.speech-button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
.speech-output-settings {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
}
.speech-voice-settings-button {
  display: inline-grid;
  width: 14px;
  height: 26px;
  padding: 0;
  place-items: center;
  border: 0;
  color: #514b4d;
  background: transparent;
}
.speech-voice-settings-button:hover {
  color: var(--color-brand);
}
.speech-voice-settings-triangle {
  width: 0;
  height: 0;
  border-right: 4px solid transparent;
  border-left: 4px solid transparent;
  border-top: 6px solid currentcolor;
}
.speech-voice-backdrop {
  position: fixed;
  z-index: 100;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(32, 24, 26, 0.34);
  backdrop-filter: blur(3px);
}
.speech-voice-menu {
  position: relative;
  display: grid;
  width: min(400px, 100%);
  max-height: calc(100dvh - 32px);
  overflow-x: hidden;
  overflow-y: auto;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
  padding: 26px 24px 22px;
  border: 1px solid var(--chat-border);
  border-radius: 20px;
  background: #fff;
  box-shadow: 0 24px 60px rgba(32, 24, 26, 0.2);
  animation: voice-menu-in 0.18s ease both;
}
@keyframes voice-menu-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.97);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.speech-voice-close {
  position: absolute;
  top: 14px;
  right: 14px;
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: var(--chat-muted);
  background: transparent;
}
.speech-voice-close:hover {
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.speech-voice-menu__head {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding-right: 30px;
}
.speech-voice-menu__icon {
  display: grid;
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  place-items: center;
  border-radius: 12px;
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.speech-voice-menu__head h2 {
  margin: 0 0 4px;
  color: var(--color-ink);
  font-size: 16px;
  font-weight: 700;
}
.speech-voice-menu__head p {
  margin: 0;
  color: var(--chat-muted);
  font-size: 12px;
  line-height: 18px;
}
.speech-voice-field {
  display: grid;
  min-width: 0;
  gap: 8px;
}
.speech-voice-field > span {
  color: var(--chat-muted);
  font-size: 12px;
  font-weight: 600;
}
.voice-select {
  position: relative;
  min-width: 0;
}
.voice-select__trigger {
  display: flex;
  width: 100%;
  min-height: 46px;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 14px;
  border: 1px solid var(--chat-border);
  border-radius: 12px;
  color: var(--color-ink);
  background: #fafafa;
  font-size: 14px;
  text-align: left;
}
.voice-select__trigger span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.voice-select__trigger svg {
  flex: 0 0 auto;
  color: var(--chat-muted);
  transition: transform 0.18s ease;
}
.voice-select__trigger:hover {
  border-color: #cfcacc;
}
.voice-select--open .voice-select__trigger,
.voice-select__trigger:focus-visible {
  border-color: var(--color-brand);
  outline: none;
  background: #fff;
  box-shadow: 0 0 0 3px var(--chat-soft-red);
}
.voice-select--open .voice-select__trigger svg {
  transform: rotate(180deg);
}
.voice-select__list {
  display: grid;
  max-height: 216px;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  margin-top: 6px;
  padding: 6px;
  overflow-x: hidden;
  overflow-y: auto;
  border: 1px solid var(--chat-border);
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 10px 24px rgba(32, 24, 26, 0.1);
  animation: voice-list-in 0.16s ease both;
  scrollbar-width: thin;
  scrollbar-color: #d9d4d6 transparent;
}
@keyframes voice-list-in {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.voice-select__list::-webkit-scrollbar {
  width: 8px;
}
.voice-select__list::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: #d9d4d6;
}
.voice-select__list button {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border: 0;
  border-radius: 9px;
  color: #3a3436;
  background: transparent;
  font-size: 13px;
  text-align: left;
}
.voice-select__list button span {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.voice-select__list button:hover {
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.voice-select__list .voice-select__option--active {
  color: var(--color-brand);
  background: var(--chat-soft-red);
  font-weight: 650;
}
.speech-voice-hint {
  margin: 0;
  color: var(--chat-muted);
  font-size: 12px;
}
.speech-voice-menu__actions {
  display: flex;
  gap: 10px;
  justify-content: flex-end;
}
.speech-voice-button {
  min-height: 40px;
  padding: 0 22px;
  border: 0;
  border-radius: 999px;
  color: #fff;
  background: var(--color-brand);
  font-size: 14px;
  font-weight: 650;
}
.speech-voice-button:hover {
  background: var(--color-brand-dark);
}
.speech-voice-button--ghost {
  border: 1px solid var(--chat-border);
  color: var(--color-brand);
  background: #fff;
}
.speech-voice-button--ghost:hover {
  border-color: var(--color-brand);
  background: var(--chat-soft-red);
}
.speech-status {
  margin: 0 20px 10px;
  color: var(--chat-muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.speech-status--error {
  color: #991826;
}
/* 模式选择器：默认收起，只显示当前模式；点开才列出四种 */
.mode-picker {
  --mode-h: 34px;
  position: relative;
  flex: 0 0 auto;
}
.mode-picker__trigger {
  display: inline-flex;
  min-height: var(--mode-h);
  align-items: center;
  gap: 5px;
  padding: 0 11px;
  border: 1px solid var(--chat-border);
  border-radius: 999px;
  color: var(--color-ink);
  background: #f4f4f4;
  font-size: 12px;
  font-weight: 600;
}
.mode-picker__trigger:hover,
.mode-picker__trigger[aria-expanded='true'] {
  border-color: var(--color-brand);
  color: #fff;
  background: var(--color-brand);
}
.mode-picker__trigger:hover img,
.mode-picker__trigger[aria-expanded='true'] img {
  filter: brightness(0) invert(1);
}
.mode-picker__trigger:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
.mode-picker__trigger img {
  width: 15px;
  height: 15px;
}
.mode-picker__trigger svg {
  opacity: 0.6;
}
/* 收起时箭头指向右（向右展开），展开后翻转指向左（再点收回） */
.mode-picker__chevron {
  transition: transform 0.18s ease;
}
.mode-picker__chevron--open {
  transform: rotate(180deg);
}
/* 展开后向右横向滑出四个胶囊，与触发按钮上下平齐 */
.mode-picker__menu {
  position: absolute;
  z-index: 30;
  top: 50%;
  left: calc(100% + 8px);
  margin-top: calc(var(--mode-h) / -2);
  display: flex;
  height: var(--mode-h);
  align-items: center;
  gap: 4px;
  padding: 0 4px;
  border: 1px solid var(--chat-border);
  border-radius: 999px;
  background: #fff;
  box-shadow: 0 10px 26px rgba(32, 24, 26, 0.12);
  white-space: nowrap;
  max-width: calc(100vw - 32px);
  overflow-x: auto;
  transform-origin: left center;
  animation: mode-slide-in 0.18s ease both;
}
@keyframes mode-slide-in {
  from {
    opacity: 0;
    transform: translateX(-10px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}
.mode-picker__menu button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: calc(var(--mode-h) - 2px);
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  color: #3a3436;
  background: transparent;
  font-size: 13px;
  font-weight: 650;
  text-align: left;
}
.mode-picker__menu button:hover {
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.mode-picker__menu .mode-picker__item--active {
  color: #fff;
  background: var(--color-brand);
}
.mode-picker__menu img {
  width: 17px;
  height: 17px;
  flex: 0 0 17px;
}
.mode-picker__menu .mode-picker__item--active img {
  filter: brightness(0) invert(1);
}
.send-button {
  display: inline-flex;
  min-width: 96px;
  min-height: 32px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  color: #fff;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 4px 8px rgba(164, 0, 17, 0.22);
  font-size: 12px;
  font-weight: 650;
}
.send-button:hover {
  background: var(--color-brand-dark);
}
.send-button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
.send-button--stop {
  color: #3e383a;
  background: #eee9ea;
}
.send-button--stop:hover {
  background: #e3dcde;
}
.chat-disclaimer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin: 8px 0 0;
  color: #9a9496;
  font-size: 10px;
  text-align: center;
}
.chat-disclaimer span {
  min-width: 0;
}
.chat-backdrop {
  display: none;
}
.conversation-dialog-backdrop {
  position: fixed;
  z-index: 100;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(28, 26, 31, 0.38);
  backdrop-filter: blur(8px);
}
.conversation-dialog {
  position: relative;
  display: flex;
  width: min(600px, 100%);
  min-height: 312px;
  flex-direction: column;
  align-items: center;
  padding: 58px 100px 48px;
  border-radius: 28px;
  background: #fff;
  box-shadow: 0 24px 80px rgba(28, 26, 31, 0.2);
}
.conversation-dialog--delete {
  min-height: 288px;
}
.conversation-dialog__close {
  position: absolute;
  top: 22px;
  right: 22px;
  display: grid;
  width: 34px;
  height: 34px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: var(--color-ink);
  background: transparent;
}
.conversation-dialog__close:hover {
  background: #f4f4f4;
}
.conversation-dialog h2 {
  margin: 0 0 26px;
  font-family: var(--serif);
  font-size: 36px;
  font-weight: 900;
  line-height: 1.2;
}
.conversation-dialog input {
  width: 100%;
  height: 42px;
  padding: 0 16px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  outline: 0;
}
.conversation-dialog input:focus {
  border-color: var(--color-brand);
  box-shadow: 0 0 0 3px rgba(146, 3, 3, 0.08);
}
.conversation-dialog--delete h2 {
  margin-bottom: 14px;
}
.conversation-dialog--delete > p {
  margin: 0;
  color: var(--color-muted);
  font-size: 12px;
}
.conversation-dialog__actions {
  display: flex;
  justify-content: center;
  gap: 14px;
  margin-top: 34px;
}
.conversation-dialog__actions button {
  min-width: 84px;
  min-height: 48px;
  padding: 0 24px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-ink);
  background: #fff;
}
.conversation-dialog__actions .conversation-dialog__confirm {
  border: 0;
  color: #fff;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 8px 11px rgba(164, 0, 17, 0.28);
}
.conversation-dialog__actions .conversation-dialog__confirm:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
@media (max-width: 900px) {
  .chat-page,
  .chat-page--sidebar {
    display: block;
  }
  .chat-sidebar {
    position: fixed;
    z-index: 19;
    top: var(--header-height);
    bottom: 0;
    left: 0;
    width: min(320px, calc(100vw - 42px));
    box-shadow: 12px 0 30px rgba(30, 18, 21, 0.2);
  }
  .chat-sidebar__resizer {
    display: none;
  }
  .chat-backdrop {
    position: fixed;
    z-index: 18;
    inset: var(--header-height) 0 0;
    display: block;
    width: 100%;
    height: auto;
    padding: 0;
    border: 0;
    background: rgba(34, 21, 25, 0.34);
  }
  .chat-workspace {
    height: 100%;
  }
  .mode-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .chat-messages {
    padding-inline: 24px;
  }
}
@media (max-width: 600px) {
  .chat-page {
    min-height: 560px;
  }
  .chat-toolbar {
    min-height: 56px;
    flex-basis: 56px;
    padding-inline: 12px;
  }
  .toolbar-new-chat span {
    display: none;
  }
  .toolbar-new-chat {
    width: 38px;
    padding: 0;
    justify-content: center;
  }
  .chat-welcome {
    width: calc(100% - 28px);
    min-height: 235px;
    flex-basis: 235px;
    justify-content: flex-end;
    padding: 30px 0 36px;
  }
  .chat-welcome h1 {
    font-size: 44px;
    line-height: 1.35;
    letter-spacing: 0.08em;
  }
  .welcome-copy {
    font-size: 18px;
  }
  .mode-grid {
    gap: 8px;
    margin-top: 24px;
  }
  .mode-grid button {
    min-height: 84px;
    gap: 8px;
    padding: 13px 11px;
  }
  .mode-grid small {
    font-size: 10px;
  }
  .chat-messages {
    padding: 24px 13px 18px;
  }
  .chat-message {
    gap: 8px;
    margin-bottom: 20px;
  }
  .assistant-avatar {
    width: 32px;
    height: 32px;
    flex-basis: 32px;
  }
  .assistant-avatar img {
    top: 4px;
    left: 4px;
    height: 24px;
  }
  .message-bubble {
    max-width: 100%;
    font-size: 13px;
  }
  .chat-message--assistant .message-bubble {
    max-width: 100%;
  }
  .chat-composer-wrap {
    width: calc(100% - 20px);
    padding-bottom: 8px;
  }
  .chat-composer textarea {
    min-height: 64px;
    padding: 13px 13px 7px;
    font-size: 13px;
  }
  .chat-composer-wrap--welcome .chat-composer {
    min-height: 190px;
  }
  .chat-composer-wrap--welcome .chat-composer textarea {
    min-height: 116px;
    padding: 20px 18px 8px;
  }
  .chat-composer__actions {
    flex-wrap: wrap;
    align-items: flex-end;
    padding: 0 8px 8px;
  }
  .mode-picker {
    --mode-h: 30px;
    max-width: 100%;
  }
  .mode-picker__trigger {
    padding-inline: 10px;
    font-size: 12px;
  }
  .mode-picker__trigger img {
    width: 15px;
    height: 15px;
  }
  .mode-picker__menu button {
    padding: 0 11px;
    font-size: 12px;
  }
  .speech-button,
  .speech-output-button {
    width: 34px;
    height: 34px;
    flex-basis: 34px;
  }
  .send-button {
    min-width: 100px;
    min-height: 34px;
    padding-inline: 12px;
  }
  .send-button svg {
    display: none;
  }
  .chat-disclaimer {
    align-items: flex-start;
    padding-inline: 10px;
    line-height: 1.45;
  }
  .conversation-dialog {
    min-height: 270px;
    padding: 56px 24px 36px;
    border-radius: 22px;
  }
  .conversation-dialog h2 {
    font-size: 28px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .typing-indicator i {
    animation: none;
  }
}

/* ---------- 窄屏适配：模式条与语音弹窗 ---------- */
@media (max-width: 760px) {
  /* 让模式条以整个输入按钮行为参照，不再从触发按钮右侧向外撑 */
  .chat-composer__actions {
    position: relative;
  }
  .mode-picker {
    position: static;
  }
  .mode-picker__menu {
    top: auto;
    right: 6px;
    bottom: calc(100% + 6px);
    left: 6px;
    width: auto;
    height: auto;
    margin-top: 0;
    max-width: none;
    flex-wrap: wrap;
    gap: 2px;
    padding: 6px;
    border-radius: 14px;
    overflow: visible;
  }
  .mode-picker__menu button {
    flex: 1 1 auto;
    justify-content: center;
    height: 34px;
    padding: 0 10px;
  }
}

@media (max-width: 600px) {
  .speech-voice-menu {
    width: 100%;
    padding: 22px 18px 18px;
    border-radius: 18px;
  }
  .document-library {
    padding: 12px;
  }
  .document-library__panel {
    border-radius: 16px;
  }
  .library-table__head,
  .library-row {
    grid-template-columns: minmax(0, 1fr) 108px;
  }
  .library-table__head span:nth-child(2),
  .library-table__head span:nth-child(3),
  .library-table__head span:nth-child(4),
  .library-row__cell {
    display: none;
  }
  .document-modal {
    padding: 12px;
  }
  .document-modal__body {
    padding: 18px 16px 24px;
  }
  .speech-voice-menu__actions {
    flex-direction: row;
  }
  .speech-voice-button {
    flex: 1 1 0;
    padding: 0 12px;
  }
  .speech-voice-menu__head h2 {
    font-size: 15px;
  }
}

/* ---------- 会话检索 / 归档 / 圆角细节 ---------- */
.chat-sidebar__head-actions {
  display: flex;
  flex: 0 0 auto;
  flex-direction: row;
  align-items: center;
  gap: 8px;
}
.chat-icon-button {
  border-radius: 10px;
}
.sidebar-search {
  display: flex;
  min-height: 42px;
  align-items: center;
  gap: 8px;
  margin: -6px 0 14px;
  padding: 0 12px;
  border: 1px solid var(--chat-border);
  border-radius: 12px;
  background: #faf9f9;
}
.sidebar-search__icon {
  flex: 0 0 auto;
  color: var(--chat-muted);
}
.sidebar-search input {
  width: 100%;
  min-width: 0;
  padding: 10px 0;
  border: 0;
  outline: 0;
  color: var(--color-ink);
  background: transparent;
  font-size: 13px;
}
.sidebar-search input::-webkit-search-cancel-button {
  display: none;
}
.sidebar-search__clear {
  display: grid;
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: var(--chat-muted);
  background: transparent;
}
.sidebar-search__clear:hover {
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.new-chat-button {
  justify-content: center;
  border-radius: 999px;
}
/* 侧栏内焦点圈内嵌，避免浮起的红色方框 */
.chat-sidebar button:focus-visible,
.chat-sidebar input:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: -2px;
}
/* 项目头/行的按钮已有背景与文字色反馈，不再叠一层描边 */
.chat-sidebar .project-toggle:focus-visible,
.chat-sidebar .project-add:focus-visible,
.chat-sidebar .project-head .history-more:focus-visible {
  outline: none;
}
.history-row {
  border-radius: 12px;
}
/* 项目头与组内对话连成一体：相接处不做圆角 */
.history-group--project:has(> .history-row) > .project-head--active,
.history-group--project:has(> .history-row) > .project-head:hover {
  border-radius: 12px 12px 0 0;
}
.project-head--active + .history-row,
.project-head:hover + .history-row {
  border-radius: 0 0 12px 12px;
}
.history-group--project > .history-row + .history-row {
  margin-top: 2px;
}
.history-archive {
  margin-top: 22px;
  padding-top: 14px;
  border-top: 1px solid var(--chat-border);
}
.history-archive__toggle {
  display: flex;
  width: 100%;
  min-height: 36px;
  align-items: center;
  gap: 8px;
  padding: 0 8px;
  border: 0;
  border-radius: 10px;
  color: #6f696b;
  background: transparent;
  font-size: 12px;
  font-weight: 600;
}
.history-archive__toggle:hover {
  color: var(--color-brand);
  background: var(--chat-soft-red);
}
.history-archive__toggle small {
  margin-left: auto;
  color: var(--chat-muted);
  font-size: 11px;
  font-weight: 500;
}
.history-groups--archive {
  margin-top: 6px;
}
</style>
