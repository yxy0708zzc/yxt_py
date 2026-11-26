<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { appPath } from '../../shared/utils/appPath'
import { useAuthStore } from '../../shared/stores/auth'
import { useMessagesStore } from '../../shared/stores/messages'
import BusyStatus from '../../shared/components/BusyStatus.vue'

const route = useRoute()
const auth = useAuthStore()
const store = useMessagesStore()
const loading = ref(false)
const error = ref('')
let loadRevision = 0

onBeforeUnmount(() => {
  loadRevision++
})

const notification = computed(() =>
  store.items.find((item) => item.id === String(route.params.id)),
)

function attachmentUrl(messageId: string, documentId: string) {
  return appPath(`/api/v1/messages/${messageId}/attachments/${documentId}`)
}
function formatSize(size: number) {
  return size >= 1024 * 1024
    ? `${(size / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(size / 1024))} KB`
}

async function load() {
  const revision = ++loadRevision
  const id = String(route.params.id)
  loading.value = true
  error.value = ''
  try {
    if (!store.items.length) await store.load()
    const item = store.items.find((entry) => entry.id === id)
    if (item && !item.read) await store.markRead([id])
    if (store.error) error.value = store.error
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '消息加载失败'
  } finally {
    if (revision === loadRevision) loading.value = false
  }
}
watch(() => route.params.id, load, { immediate: true })
</script>

<template>
  <main class="notification-detail page-container">
    <RouterLink to="/workspace/messages">← 返回消息</RouterLink>
    <BusyStatus v-if="error" />
    <p v-else-if="loading" role="status">正在加载消息…</p>
    <article v-else-if="notification">
      <h1>{{ notification.title }}</h1>
      <time>{{ notification.createdAt }}</time>
      <p class="notification-detail__body">{{ notification.body }}</p>
      <ul v-if="notification.attachments?.length" class="notification-detail__files">
        <li v-for="file in notification.attachments" :key="file.id">
          <span class="notification-detail__file-name">{{ file.filename }}</span>
          <span class="notification-detail__file-meta">
            {{ (file.ext || 'docx').toUpperCase() }}{{ file.size ? ` · ${formatSize(file.size)}` : '' }}
          </span>
          <a :href="attachmentUrl(notification.id, file.id)" :download="file.filename">下载</a>
        </li>
      </ul>
      <RouterLink
        v-if="auth.user?.qualification === 'rejected' && /资质/.test(notification.title)"
        to="/qualification/edit"
        >根据审核意见修改资质信息</RouterLink
      >
    </article>
    <section v-else class="notification-detail__missing">
      <h1>消息不存在或已删除</h1>
      <RouterLink to="/workspace/messages">返回消息</RouterLink>
    </section>
  </main>
</template>

<style scoped>
.notification-detail {
  width: min(calc(100% - 48px), 1100px);
  min-height: 780px;
  padding: 52px 0 96px;
}

.notification-detail > a,
.notification-detail__missing a {
  font-size: 14px;
  text-decoration: none;
}

.notification-detail > a:hover,
.notification-detail__missing a:hover {
  color: var(--color-brand);
}

.notification-detail article {
  padding: 92px 46px 80px;
}

.notification-detail__eyebrow {
  margin: 0 0 12px;
  color: var(--color-brand);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 4px;
}

.notification-detail h1 {
  max-width: 860px;
  margin: 0 0 16px;
  font-family: var(--serif);
  font-size: 36px;
  line-height: 1.4;
}

.notification-detail time {
  color: var(--color-muted);
  font-size: 13px;
}

.notification-detail__body {
  max-width: 1000px;
  margin: 52px 0 0;
  padding-top: 34px;
  border-top: 1px solid var(--color-border);
  font-size: 16px;
  line-height: 2;
  white-space: pre-wrap;
}

/* 站内消息附件 */
.notification-detail__files {
  max-width: 1000px;
  margin: 28px 0 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: #fff;
}

.notification-detail__files li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
}

.notification-detail__files li + li {
  border-top: 1px solid var(--color-border);
}

.notification-detail__file-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--color-ink);
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notification-detail__file-meta {
  flex: 0 0 auto;
  color: #a89ea3;
  font-size: 12px;
}

.notification-detail__files a {
  flex: 0 0 auto;
  color: var(--color-brand);
  font-size: 13px;
  text-decoration: none;
}

.notification-detail__files a:hover {
  text-decoration: underline;
}

.notification-detail__missing {
  padding: 140px 0;
  text-align: center;
}

@media (max-width: 600px) {
  .notification-detail article {
    padding: 64px 4px;
  }

  .notification-detail h1 {
    font-size: 28px;
  }
}
</style>
