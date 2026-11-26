<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { CheckCheck, Inbox, Mail, Send, Trash2 } from 'lucide-vue-next'
import { localAuthRequest } from '../../shared/api/localAuth'
import { appPath } from '../../shared/utils/appPath'
import { useAuthStore } from '../../shared/stores/auth'
import { useMessagesStore, type WorkspaceMessage } from '../../shared/stores/messages'

const auth = useAuthStore()
const store = useMessagesStore()
const router = useRouter()

type View = 'inbox' | 'sent' | 'compose'
const view = ref<View>('inbox')
const filter = ref<'all' | 'unread'>('all')
const busy = ref(false)
const expanded = ref('')

const units = ref<{ id: string; name: string }[]>([])
const form = reactive({ depts: [] as string[], subject: '', body: '' })
const notice = ref('')
const errorText = ref('')

const tabs = computed(() => [
  { key: 'inbox' as const, label: '收信', icon: Inbox, count: store.unreadCount },
  { key: 'sent' as const, label: '已发送', icon: Send, count: store.sent.length },
  { key: 'compose' as const, label: '发信', icon: Mail, count: 0 },
])

const visible = computed(() => (filter.value === 'unread' ? store.unread : store.items))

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
  await router.push({ name: 'workspace-message-detail', params: { id: item.id } })
}

async function switchView(next: View) {
  view.value = next
  errorText.value = ''
  notice.value = ''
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
    })
    notice.value = `已发送给 ${result.departments.join('、')}，共 ${result.total} 人`
    form.subject = ''
    form.body = ''
    form.depts = []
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
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="messages-side__item"
        :class="{ 'is-active': view === tab.key }"
        @click="switchView(tab.key)"
      >
        <component :is="tab.icon" :size="15" />
        <span>{{ tab.label }}</span>
        <em v-if="tab.count" class="messages-side__count">{{ tab.count > 99 ? '99+' : tab.count }}</em>
      </button>
    </aside>

    <section class="messages-body">
      <!-- 收信 -->
      <template v-if="view === 'inbox'">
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
            :class="{ 'is-unread': !item.read }"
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
          <li v-for="item in store.sent" :key="item.id">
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
          <small>在左侧「发信」里按部门群发站内消息。</small>
        </div>
      </template>

      <!-- 发信 -->
      <template v-else>
        <form class="messages-compose" @submit.prevent="submitSend">
          <h2>发信</h2>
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
          <label class="compose-field">
            <span class="compose-label">正文</span>
            <textarea
              v-model="form.body"
              rows="8"
              maxlength="1500"
              placeholder="不超过 1500 字，会自动附上“发件人 · 站内消息”落款"
            />
          </label>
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
  grid-template-columns: 168px minmax(0, 1fr);
  background: #fbfafb;
}
.messages-side {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 18px 10px;
  border-right: 1px solid var(--color-border);
  background: #fff;
}
.messages-side__item {
  display: flex;
  align-items: center;
  gap: 8px;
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
.messages-body {
  min-width: 0;
  overflow-y: auto;
  padding: 20px clamp(16px, 3vw, 32px) 40px;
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
  cursor: default;
}
.messages-list--sent li:hover {
  background: #fff;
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
  max-width: 680px;
  flex-direction: column;
  gap: 16px;
  padding: 22px;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(42, 34, 38, 0.05);
}
.messages-compose h2 {
  margin: 0;
  color: #2a2226;
  font-size: 15px;
  font-weight: 600;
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
  justify-content: flex-end;
}
.compose-actions button {
  height: 34px;
  padding: 0 22px;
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
</style>
