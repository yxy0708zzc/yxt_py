<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CheckCheck, Inbox, Paperclip, PenLine, Send, Trash2, X, ArrowLeft } from 'lucide-vue-next'
import { localAuthRequest } from '../../shared/api/localAuth'
import { appPath } from '../../shared/utils/appPath'
import { useAuthStore } from '../../shared/stores/auth'
import { useMessagesStore, type WorkspaceMessage } from '../../shared/stores/messages'

const auth = useAuthStore()
const store = useMessagesStore()
const router = useRouter()
const route = useRoute()

type View = 'inbox' | 'sent' | 'compose'
const view = ref<View>('inbox')
const filter = ref<'all' | 'unread'>('all')
const busy = ref(false)
const expanded = ref('')

const units = ref<{ id: string; name: string }[]>([])
const form = reactive({ depts: [] as string[], subject: '', body: '' })
const notice = ref('')
const errorText = ref('')

// 发信附件：先上传拿编号，发送时只回传编号
interface ComposeAttachment {
  id: string
  filename: string
  ext: string
  size: number
}
const attachments = ref<ComposeAttachment[]>([])
const uploading = ref(false)
const dragging = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const MAX_FILES = 5
const MAX_FILE_BYTES = 10 * 1024 * 1024
const FILE_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'csv', 'txt', 'md', 'json', 'png', 'jpg', 'jpeg', 'webp']

const visible = computed(() => (filter.value === 'unread' ? store.unread : store.items))

// 右侧详情：选中态放 URL（?id=），刷新/分享都能还原，侧边栏始终不离开页面
const selectedId = computed(() => String(route.query.id || ''))
const selected = computed(() => {
  const id = selectedId.value
  if (!id) return null
  const pool = view.value === 'sent' ? store.sent : store.items
  return pool.find((item) => item.id === id) ?? null
})

function summary(text: string, limit = 90) {
  const value = (text || '').replace(/\s+/g, ' ').trim()
  return value.length > limit ? `${value.slice(0, limit)}…` : value
}

function when(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function act(task: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  errorText.value = ''
  try {
    await task()
  } catch (e) {
    errorText.value = e instanceof Error ? e.message : '操作失败'
  } finally {
    busy.value = false
  }
}

function markAll() {
  void act(() => store.markRead(store.unread.map((item) => item.id)))
}

function clearAll() {
  void act(() => store.remove(store.items.map((item) => item.id)))
}

function downloadUrl(messageId: string, docId: string) {
  return appPath(`/api/v1/messages/${messageId}/attachments/${docId}`)
}

function toggleFiles(id: string) {
  expanded.value = expanded.value === id ? '' : id
}

async function openMessage(item: WorkspaceMessage) {
  if (!item.read) void store.markRead([item.id]).catch(() => {})
  await selectMessage(item.id)
}

function openSent(id: string) {
  void selectMessage(id)
}

async function selectMessage(id: string) {
  const current = selectedId.value
  await router.replace({
    path: route.path,
    query: current === id ? route.query : { ...route.query, id },
  })
}

function closeDetail() {
  const next = { ...route.query }
  delete next.id
  void router.replace({ path: route.path, query: next })
}

async function deleteSelected() {
  const item = selected.value
  if (!item || !('read' in item)) return
  await act(() => store.remove([item.id]))
  closeDetail()
}

async function switchView(next: View) {
  view.value = next
  errorText.value = ''
  notice.value = ''
  if (route.query.id) closeDetail()
  if (next === 'inbox' && !store.items.length) await store.load()
  if (next === 'sent') await store.loadSent()
  if (next === 'compose' && !units.value.length) await loadUnits()
}

async function loadUnits() {
  try {
    const tree = await localAuthRequest<{ units: { id: string; name: string }[] }>('org/tree')
    units.value = tree.units.map((unit) => ({ id: unit.id, name: unit.name }))
  } catch {
    units.value = []
  }
}

function toggleDept(name: string) {
  const index = form.depts.indexOf(name)
  if (index >= 0) form.depts.splice(index, 1)
  else form.depts.push(name)
}

function fileSize(bytes: number) {
  if (!bytes) return '0 KB'
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(bytes / 1024))} KB`
}

async function uploadFiles(files: File[]) {
  if (!files.length || uploading.value) return
  errorText.value = ''
  uploading.value = true
  try {
    for (const file of files) {
      if (attachments.value.length >= MAX_FILES) {
        errorText.value = `最多附带 ${MAX_FILES} 个附件`
        break
      }
      const extension = file.name.split('.').pop()?.toLowerCase() || ''
      if (!FILE_EXTENSIONS.includes(extension)) {
        errorText.value = `不支持的文件类型：${extension || '未知'}（仅支持 ${FILE_EXTENSIONS.join('、')}）`
        continue
      }
      if (!file.size) {
        errorText.value = '不能上传空文件。'
        continue
      }
      if (file.size > MAX_FILE_BYTES) {
        errorText.value = '单个附件不能超过 10 MB。'
        continue
      }
      const body = new FormData()
      body.append('file', file)
      const response = await fetch(appPath('/api/local-auth/messages/attachments'), {
        method: 'POST',
        credentials: 'same-origin',
        body,
      })
      const data = (await response.json().catch(() => ({}))) as {
        attachment_id?: string
        filename?: string
        ext?: string
        size?: number
        message?: string
      }
      if (!response.ok || !data.attachment_id) {
        errorText.value = data.message || '附件上传失败，请稍后重试。'
        continue
      }
      attachments.value = [
        ...attachments.value,
        {
          id: data.attachment_id,
          filename: data.filename || file.name,
          ext: data.ext || extension,
          size: data.size || file.size,
        },
      ]
    }
  } finally {
    uploading.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

function pickFiles(event: Event) {
  const input = event.target as HTMLInputElement
  void uploadFiles(Array.from(input.files || []))
}

function removeAttachment(id: string) {
  attachments.value = attachments.value.filter((item) => item.id !== id)
}

function onDragOver(event: DragEvent) {
  event.preventDefault()
  dragging.value = true
}

function onDragLeave(event: DragEvent) {
  const target = event.currentTarget as HTMLElement | null
  if (target && event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return
  dragging.value = false
}

function onDrop(event: DragEvent) {
  event.preventDefault()
  dragging.value = false
  void uploadFiles(Array.from(event.dataTransfer?.files || []))
}

async function submitSend() {
  if (busy.value) return
  errorText.value = ''
  notice.value = ''
  if (!form.depts.length) {
    errorText.value = '请选择至少一个收件部门'
    return
  }
  if (!form.subject.trim()) {
    errorText.value = '请填写标题'
    return
  }
  if (!form.body.trim()) {
    errorText.value = '请填写正文'
    return
  }
  busy.value = true
  try {
    const result = await store.send({
      deptNames: [...form.depts],
      subject: form.subject.trim(),
      body: form.body.trim(),
      attachmentIds: attachments.value.map((item) => item.id),
    })
    notice.value = `已发送给 ${result.departments.join('、')}，共 ${result.total} 人`
    form.subject = ''
    form.body = ''
    form.depts = []
    attachments.value = []
    view.value = 'sent'
  } catch (e) {
    errorText.value = e instanceof Error ? e.message : '发送失败'
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  if (auth.isLoggedIn) void store.load()
})
</script>

<template>
  <main class="messages-page">
    <aside class="messages-side">
      <header class="messages-side__head">
        <span class="messages-side__eyebrow">站内消息</span>
        <h1>信箱</h1>
      </header>

      <button
        type="button"
        class="messages-side__compose"
        :class="{ 'is-active': view === 'compose' }"
        @click="switchView('compose')"
      >
        <PenLine :size="15" />
        写站内信
      </button>

      <p class="messages-side__label">文件夹</p>
      <nav class="messages-side__nav" aria-label="信箱文件夹">
        <button
          type="button"
          class="messages-side__item"
          :class="{ 'is-active': view === 'inbox' }"
          @click="switchView('inbox')"
        >
          <Inbox :size="16" />
          <span>收件箱</span>
          <em v-if="store.unreadCount" class="messages-side__count">
            {{ store.unreadCount > 99 ? '99+' : store.unreadCount }}
          </em>
        </button>
        <button
          type="button"
          class="messages-side__item"
          :class="{ 'is-active': view === 'sent' }"
          @click="switchView('sent')"
        >
          <Send :size="16" />
          <span>已发送</span>
        </button>
      </nav>

      <footer class="messages-side__foot">
        <p class="messages-side__stat">
          <strong>{{ store.unreadCount }}</strong> 封未读
        </p>
        <p class="messages-side__hint">站内信仅在本系统内可见</p>
      </footer>
    </aside>

    <section class="messages-body">
      <!-- 消息详情：占满右侧主区，左侧信封栏不动，返回即回列表 -->
      <article v-if="selected && view !== 'compose'" class="messages-detail">
        <header class="messages-detail__bar">
          <button type="button" class="messages-detail__back" @click="closeDetail()">
            <ArrowLeft :size="15" /> 返回列表
          </button>
          <button
            v-if="'read' in selected"
            type="button"
            class="messages-detail__danger"
            :disabled="busy"
            @click="deleteSelected"
          >
            <Trash2 :size="14" /> 删除
          </button>
        </header>
        <div class="messages-detail__card">
          <h1>{{ selected.title }}</h1>
          <p class="messages-detail__meta">
            <span>{{ when(selected.createdAt) }}</span>
            <span v-if="'recipients' in selected">· 收件 {{ selected.recipients }} 人</span>
            <span v-else-if="selected.attachments?.length">
              · {{ selected.attachments.length }} 个附件
            </span>
          </p>
          <div class="messages-detail__body">{{ selected.body }}</div>
          <ul v-if="selected.attachments?.length" class="messages-detail__files">
            <li v-for="file in selected.attachments" :key="file.id">
              <Paperclip :size="13" />
              <a :href="downloadUrl(selected.id, file.id)" :download="file.filename">
                {{ file.filename || '附件' }}
              </a>
              <span>
                {{ (file.ext || '').toUpperCase()
                }}{{ file.size ? ` · ${fileSize(file.size)}` : '' }}
              </span>
            </li>
          </ul>
        </div>
      </article>

      <!-- 收信 -->
      <template v-else-if="view === 'inbox'">
        <div class="messages-bar">
          <div class="messages-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              :aria-selected="filter === 'all'"
              :class="{ active: filter === 'all' }"
              @click="filter = 'all'"
            >
              全部 {{ store.items.length }}
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="filter === 'unread'"
              :class="{ active: filter === 'unread' }"
              @click="filter = 'unread'"
            >
              未读 {{ store.unreadCount }}
            </button>
          </div>
          <div class="messages-actions">
            <button type="button" :disabled="busy || !store.unreadCount" @click="markAll">
              <CheckCheck :size="14" /> 全部已读
            </button>
            <button
              type="button"
              class="is-ghost"
              :disabled="busy || !store.items.length"
              @click="clearAll"
            >
              <Trash2 :size="14" /> 清空
            </button>
          </div>
        </div>

        <p v-if="store.error" class="messages-error" role="alert">{{ store.error }}</p>
        <p v-if="errorText" class="messages-error" role="alert">{{ errorText }}</p>

        <ul v-if="visible.length" class="messages-list">
          <li
            v-for="item in visible"
            :key="item.id"
            :class="{ 'is-unread': !item.read, 'is-active': selectedId === item.id }"
            @click="openMessage(item)"
          >
            <span class="messages-dot" aria-hidden="true" />
            <div class="messages-main">
              <strong>{{ item.title }}</strong>
              <p>{{ summary(item.body) }}</p>
            </div>
            <div class="messages-row-actions">
              <button
                v-if="!item.read"
                type="button"
                class="messages-act"
                :disabled="busy"
                @click.stop="act(() => store.markRead([item.id]))"
              >
                标为已读
              </button>
              <button
                v-if="item.attachments?.length"
                type="button"
                class="messages-act"
                @click.stop="toggleFiles(item.id)"
              >
                下载附件{{ item.attachments.length > 1 ? `(${item.attachments.length})` : '' }}
              </button>
              <button
                type="button"
                class="messages-act is-danger"
                :disabled="busy"
                @click.stop="act(() => store.remove([item.id]))"
              >
                删除
              </button>
            </div>
            <time>{{ when(item.createdAt) }}</time>
            <div v-if="expanded === item.id" class="messages-files">
              <a
                v-for="file in item.attachments"
                :key="file.id"
                :href="downloadUrl(item.id, file.id)"
                :download="file.filename"
                @click.stop
              >
                {{ file.filename || '附件' }}
                <small>{{ (file.ext || '').toUpperCase() }}</small>
              </a>
            </div>
          </li>
        </ul>

        <div v-else class="messages-empty">
          <Inbox :size="28" />
          <p>{{ filter === 'unread' ? '没有未读消息' : '还没有收到消息' }}</p>
          <small>组织管理员或同事发来的通知会出现在这里。</small>
        </div>
      </template>

      <!-- 已发送 -->
      <template v-else-if="view === 'sent'">
        <div class="messages-bar">
          <p class="messages-hint">同一次群发合并为一条</p>
        </div>
        <p v-if="store.error" class="messages-error" role="alert">{{ store.error }}</p>
        <ul v-if="store.sent.length" class="messages-list messages-list--sent">
          <li
            v-for="item in store.sent"
            :key="item.id"
            :class="{ 'is-active': selectedId === item.id }"
            @click="openSent(item.id)"
          >
            <div class="messages-main">
              <strong>{{ item.title }}</strong>
              <p>{{ summary(item.body, 80) }}</p>
            </div>
            <span class="messages-to">{{ item.recipients }} 人</span>
            <span v-if="item.attachments?.length" class="messages-files-count">
              📎 {{ item.attachments.length }}
            </span>
            <time>{{ when(item.createdAt) }}</time>
          </li>
        </ul>
        <div v-else class="messages-empty">
          <Send :size="28" />
          <p>还没有发送过消息</p>
          <small>在左侧「写站内信」里按部门群发站内消息。</small>
        </div>
      </template>

      <!-- 发信 -->
      <template v-else>
        <form
          class="messages-compose"
          :class="{ 'is-dragging': dragging }"
          @submit.prevent="submitSend"
          @dragover="onDragOver"
          @dragleave="onDragLeave"
          @drop="onDrop"
        >
          <header class="compose-head">
            <div>
              <h2>写站内信</h2>
              <p>按部门群发，收件人在「收件箱」里查看</p>
            </div>
            <span class="compose-picked">已选 {{ form.depts.length }} 个部门</span>
          </header>
          <div class="compose-field">
            <span class="compose-label">收件部门</span>
            <div class="compose-depts">
              <button
                v-for="unit in units"
                :key="unit.id"
                type="button"
                :class="{ 'is-picked': form.depts.includes(unit.name) }"
                @click="toggleDept(unit.name)"
              >
                {{ unit.name }}
              </button>
              <p v-if="!units.length" class="compose-hint">
                你还没有加入组织，或组织内还没有部门。
              </p>
            </div>
          </div>
          <label class="compose-field">
            <span class="compose-label">标题</span>
            <input v-model="form.subject" type="text" maxlength="60" placeholder="不超过 60 字" />
          </label>
          <label class="compose-field compose-field--body">
            <span class="compose-label">正文</span>
            <textarea
              v-model="form.body"
              rows="8"
              maxlength="1500"
              placeholder="不超过 1500 字，会自动附上“发件人 · 站内消息”落款；也可以把文件直接拖到这里"
            />
          </label>

          <div class="compose-field">
            <span class="compose-label">
              附件（可选，最多 5 个）
              <span v-if="uploading" class="compose-uploading">上传中…</span>
            </span>
            <div class="compose-files">
              <span v-for="file in attachments" :key="file.id" class="compose-file">
                <Paperclip :size="13" />
                <span class="compose-file__name">{{ file.filename }}</span>
                <em>{{ fileSize(file.size) }}</em>
                <button
                  type="button"
                  class="compose-file__remove"
                  :aria-label="`移除附件 ${file.filename}`"
                  @click="removeAttachment(file.id)"
                >
                  <X :size="15" />
                </button>
              </span>
              <button
                type="button"
                class="compose-file-add"
                :disabled="uploading || attachments.length >= MAX_FILES"
                @click="fileInput?.click()"
              >
                <Paperclip :size="13" /> 选择文件
              </button>
              <span class="compose-drop-hint">也可以把文件拖进这个表单</span>
            </div>
            <input
              ref="fileInput"
              class="compose-file-input"
              type="file"
              multiple
              :accept="FILE_EXTENSIONS.map((ext) => `.${ext}`).join(',')"
              @change="pickFiles"
            />
          </div>

          <p v-if="errorText" class="messages-error" role="alert">{{ errorText }}</p>
          <p v-if="notice" class="messages-ok">{{ notice }}</p>
          <div class="compose-actions">
            <button type="submit" :disabled="busy">{{ busy ? '发送中…' : '发送' }}</button>
          </div>
        </form>
      </template>
    </section>
  </main>
</template>

<style scoped>
.messages-page {
  display: grid;
  height: 100%;
  min-height: 0;
  grid-template-columns: 196px minmax(0, 1fr);
  background: #fbfafb;
}
.messages-side {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 18px 12px 14px;
  border-right: 1px solid var(--color-border);
  background: #fff;
}
.messages-side__head {
  padding: 2px 8px 6px;
}
.messages-side__eyebrow {
  display: block;
  color: #a2948f;
  font-size: 10px;
  letter-spacing: 0.12em;
}
.messages-side__head h1 {
  margin: 2px 0 0;
  color: var(--color-ink, #322a28);
  font-size: 19px;
  font-weight: 650;
}
.messages-side__compose {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 9px 12px;
  border: 0;
  border-radius: 10px;
  background: var(--color-brand, #821d12);
  color: #fff;
  font-size: 13px;
  cursor: pointer;
  transition: filter 0.15s ease;
}
.messages-side__compose:hover {
  filter: brightness(1.08);
}
.messages-side__compose.is-active {
  box-shadow: 0 0 0 2px #f3d9d5 inset;
}
.messages-side__label {
  margin: 10px 8px 2px;
  color: #a2948f;
  font-size: 11px;
  letter-spacing: 0.08em;
}
.messages-side__nav {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.messages-side__item {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #6b626a;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.messages-side__item:hover {
  background: #fdf3f4;
  color: var(--color-brand);
}
.messages-side__item.is-active {
  background: #fdeef0;
  color: var(--color-brand);
  font-weight: 600;
}
.messages-side__count {
  margin-left: auto;
  padding: 0 6px;
  border-radius: 999px;
  background: #c81623;
  color: #fff;
  font-size: 10px;
  font-style: normal;
  line-height: 16px;
}
.messages-side__foot {
  margin-top: auto;
  padding: 12px 8px 2px;
  border-top: 1px solid #f1eae8;
}
.messages-side__stat {
  margin: 0 0 3px;
  color: #6b626a;
  font-size: 12px;
}
.messages-side__stat strong {
  color: var(--color-brand, #821d12);
  font-size: 15px;
}
.messages-side__hint {
  margin: 0;
  color: #a2948f;
  font-size: 11px;
  line-height: 1.6;
}
.messages-body {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow-y: auto;
  padding: 20px clamp(16px, 3vw, 32px) 40px;
}
.messages-body:has(.messages-detail) {
  /* 详情态不留大底边，卡片正好贴满右侧主区 */
  padding-bottom: 20px;
}
.messages-detail {
  display: flex;
  width: 100%;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 12px;
}
.messages-detail__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.messages-detail__back {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px 0 9px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #4a4448;
  font-size: 12.5px;
  cursor: pointer;
}
.messages-detail__back:hover {
  border-color: #e0b8c0;
  background: #fdf6f7;
  color: var(--color-brand);
}
.messages-detail__danger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #6b626a;
  font-size: 12.5px;
  cursor: pointer;
}
.messages-detail__danger:hover:not(:disabled) {
  border-color: #f0c2c8;
  background: #fdeef0;
  color: #b5121f;
}
.messages-detail__danger:disabled {
  opacity: 0.55;
  cursor: default;
}
.messages-detail__card {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  padding: 28px clamp(20px, 3vw, 36px) 32px;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(42, 34, 38, 0.05);
}
.messages-detail__card h1 {
  margin: 0;
  color: #221d20;
  font-size: 21px;
  font-weight: 600;
  line-height: 1.5;
}
.messages-detail__meta {
  display: flex;
  margin: 0;
  gap: 8px;
  padding-bottom: 14px;
  border-bottom: 1px solid #f2eef0;
  color: #9a9298;
  font-size: 12px;
}
.messages-detail__body {
  color: #3a3336;
  font-size: 14px;
  line-height: 1.9;
  white-space: pre-wrap;
  word-break: break-word;
}
.messages-detail__files {
  display: flex;
  margin: 0;
  padding: 0;
  flex-direction: column;
  gap: 8px;
  list-style: none;
}
.messages-detail__files li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: #f8f5f6;
  color: #9a9298;
}
.messages-detail__files a {
  overflow: hidden;
  flex: 1;
  color: #4a4448;
  font-size: 12.5px;
  text-decoration: none;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.messages-detail__files a:hover {
  color: var(--color-brand);
}
.messages-detail__files span {
  flex: none;
  color: #b3aaaf;
  font-size: 11px;
}
.messages-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}
.messages-tabs {
  display: flex;
  gap: 6px;
}
.messages-tabs button {
  padding: 6px 14px;
  border: 0;
  border-radius: 999px;
  background: #f1ecee;
  color: #6b626a;
  font-size: 12px;
  cursor: pointer;
}
.messages-tabs button.active {
  background: #2a2226;
  color: #fff;
}
.messages-hint {
  margin: 0;
  color: #9a9298;
  font-size: 12px;
}
.messages-actions {
  display: flex;
  gap: 8px;
}
.messages-actions button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #4a4448;
  font-size: 12px;
  cursor: pointer;
}
.messages-actions button:hover:not(:disabled) {
  border-color: #e0b8c0;
  background: #fdf6f7;
  color: var(--color-brand);
}
.messages-actions button.is-ghost {
  color: #8a8589;
}
.messages-actions button:disabled {
  opacity: 0.55;
  cursor: default;
}
.messages-error {
  margin: 0 0 12px;
  color: #b5121f;
  font-size: 12px;
}
.messages-ok {
  margin: 0 0 12px;
  color: #2f8f5b;
  font-size: 12px;
}
.messages-list {
  margin: 0;
  padding: 0;
  list-style: none;
  background: #fff;
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(42, 34, 38, 0.05);
}
.messages-list li {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 13px 16px;
  border-bottom: 1px solid #f2eef0;
  cursor: pointer;
  transition: background 0.15s ease;
}
.messages-list li:last-child {
  border-bottom: none;
}
.messages-list li:hover {
  background: #fdf7f8;
}
.messages-list li.is-active {
  background: #fdf0f2;
  box-shadow: inset 3px 0 0 var(--color-brand);
}
.messages-list li.is-unread .messages-main strong {
  color: #1f1a1d;
  font-weight: 600;
}
.messages-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: transparent;
}
.messages-list li.is-unread .messages-dot {
  background: var(--color-brand);
}
.messages-main {
  min-width: 0;
}
.messages-main strong {
  display: block;
  overflow: hidden;
  color: #6b626a;
  font-size: 14px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.messages-main p {
  margin: 4px 0 0;
  overflow: hidden;
  color: #9a9298;
  font-size: 12px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.messages-row-actions {
  display: flex;
  gap: 6px;
}
.messages-act {
  height: 26px;
  padding: 0 11px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #6b626a;
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
}
.messages-act:hover:not(:disabled) {
  border-color: #e0b8c0;
  background: #fdf6f7;
  color: var(--color-brand);
}
.messages-act.is-danger:hover:not(:disabled) {
  border-color: #f0c2c8;
  background: #fdeef0;
  color: #b5121f;
}
.messages-act:disabled {
  opacity: 0.55;
  cursor: default;
}
.messages-list--sent {
  padding-left: 4px;
}
.messages-list--sent li {
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  cursor: pointer;
}
.messages-list--sent li:hover {
  background: #fdf7f8;
}
.messages-to {
  color: #8a8589;
  font-size: 12px;
}
.messages-files-count {
  color: #9a9298;
  font-size: 11px;
}
.messages-list time {
  color: #b3aaaf;
  font-size: 11px;
  white-space: nowrap;
}
.messages-files {
  display: flex;
  grid-column: 1 / -1;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 0 2px 20px;
}
.messages-files a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  background: #f6f2f3;
  color: #4a4448;
  font-size: 11.5px;
  text-decoration: none;
}
.messages-files a:hover {
  background: #fdeef0;
  color: var(--color-brand);
}
.messages-files small {
  color: #b3aaaf;
  font-size: 10px;
}
.messages-empty {
  display: flex;
  min-height: 260px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 14px;
  background: #fff;
  color: #9a9298;
}
.messages-empty p {
  margin: 0;
  color: #6b626a;
  font-size: 14px;
}
.messages-empty small {
  color: #b3aaaf;
  font-size: 12px;
}
.messages-compose {
  display: flex;
  width: 100%;
  max-width: none;
  min-height: min(640px, calc(100vh - 190px));
  box-sizing: border-box;
  flex-direction: column;
  gap: 16px;
  padding: 24px 26px;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(42, 34, 38, 0.05);
}
.compose-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid #f1eae8;
}
.compose-head h2 {
  margin: 0 0 3px;
  color: #2a2226;
  font-size: 17px;
  font-weight: 650;
}
.compose-head p {
  margin: 0;
  color: #a2948f;
  font-size: 12px;
}
.compose-picked {
  flex-shrink: 0;
  padding: 3px 10px;
  border-radius: 999px;
  background: #fdf3f4;
  color: var(--color-brand, #821d12);
  font-size: 11px;
}
.compose-field--body {
  flex: 1;
  min-height: 0;
}
.compose-field--body textarea {
  flex: 1;
  min-height: 260px;
  resize: vertical;
}
.compose-field {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.compose-label {
  color: #6b626a;
  font-size: 12px;
}
.compose-depts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.compose-depts button {
  padding: 6px 14px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #6b626a;
  font-size: 12px;
  cursor: pointer;
}
.compose-depts button.is-picked {
  border-color: transparent;
  background: #fdeef0;
  color: var(--color-brand);
  font-weight: 600;
}
.compose-hint {
  margin: 0;
  color: #9a9298;
  font-size: 12px;
}
.messages-compose input,
.messages-compose textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  outline: 0;
  resize: vertical;
}
.messages-compose input:focus,
.messages-compose textarea:focus {
  border-color: var(--color-brand);
}
.compose-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding-top: 14px;
  border-top: 1px solid #f1eae8;
}
.compose-actions::before {
  content: '发送后立即出现在对方收件箱';
  margin-right: auto;
  color: #a2948f;
  font-size: 11px;
}
.compose-actions button {
  height: 36px;
  padding: 0 26px;
  border: 0;
  border-radius: 999px;
  background: linear-gradient(135deg, #a40011, #c81623);
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.compose-actions button:disabled {
  opacity: 0.6;
  cursor: default;
}
.messages-compose.is-dragging {
  outline: 2px dashed var(--color-brand);
  outline-offset: 6px;
  background: #fff7f8;
}
@media (max-width: 760px) {
  .messages-page {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }
  .messages-side {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-right: 0;
    border-bottom: 1px solid var(--color-border);
  }
  .messages-side__head {
    width: 100%;
    padding: 0 4px 2px;
  }
  .messages-side__head h1 {
    font-size: 16px;
  }
  .messages-side__label,
  .messages-side__foot {
    display: none;
  }
  .messages-side__compose {
    padding: 7px 12px;
  }
  .messages-side__nav {
    flex-direction: row;
    gap: 6px;
  }
  .messages-side__item {
    padding: 7px 10px;
  }
  .messages-body {
    padding: 14px 14px 28px;
  }
  .messages-detail__card {
    min-height: 0;
    padding: 18px;
  }
  .messages-compose {
    min-height: 0;
    padding: 16px;
  }
  .compose-actions::before {
    display: none;
  }
}
.compose-uploading {
  margin-left: 6px;
  color: #b06a72;
  font-size: 11px;
}
.compose-files {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.compose-file {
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
.compose-file__name {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.compose-file em {
  color: #a99fa4;
  font-size: 11px;
  font-style: normal;
}
.compose-file__remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #a99fa4;
  cursor: pointer;
}
.compose-file__remove:hover {
  background: #f0dfe2;
  color: var(--color-brand);
}
.compose-file-add {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 12px;
  border: 1px dashed #d8cccf;
  border-radius: 999px;
  background: #fff;
  color: #6d6167;
  font-size: 12px;
  cursor: pointer;
}
.compose-file-add:hover:not(:disabled) {
  border-color: var(--color-brand);
  color: var(--color-brand);
}
.compose-file-add:disabled {
  opacity: 0.5;
  cursor: default;
}
.compose-drop-hint {
  color: #b3aaaf;
  font-size: 11px;
}
.compose-file-input {
  display: none;
}
</style>
