<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { localAuthRequest } from '../../api/localAuth'
interface ArchiveStatus {
  root: string
  localPath: string
  cloudStagingPath: string
  exportedAt: string | null
  lastEventSequence: number
  cloudUploadEnabled: boolean
  lastError: string | null
  accounts?: number
  messages?: number
}
const status = ref<ArchiveStatus | null>(null),
  busy = ref(false),
  error = ref(''),
  notice = ref('')
onMounted(async () => {
  try {
    status.value = await localAuthRequest<ArchiveStatus>('admin/archive/status')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '档案状态读取失败'
  }
})
async function refresh() {
  busy.value = true
  error.value = ''
  try {
    status.value = await localAuthRequest<ArchiveStatus>('admin/archive/export', {})
    notice.value = '本机档案与云端待同步副本已刷新，未进行云端上传。'
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '本地归档失败'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="local-account-section">
    <h2>管理员专用 · 交互档案</h2>
    <p class="local-muted">
      自动保存所有账户的时间、双方问答、会话信息、个人资料与核验记录。认证密码和登录凭证不会进入档案。
    </p>
    <dl v-if="status" class="archive-paths">
      <dt>本机档案</dt>
      <dd>{{ status.localPath }}</dd>
      <dt>云端待同步副本</dt>
      <dd>{{ status.cloudStagingPath }}</dd>
      <dt>最近刷新</dt>
      <dd>
        {{ status.exportedAt ? new Date(status.exportedAt).toLocaleString() : '正在建立档案' }} ·
        事件序号 {{ status.lastEventSequence }}
      </dd>
      <dt>云端状态</dt>
      <dd>仅有本地副本；上传未配置、未启用</dd>
    </dl>
    <p v-if="status?.lastError || error" class="local-error" role="alert">
      {{ error || status?.lastError }}
    </p>
    <p v-if="notice" class="local-success" role="status">{{ notice }}</p>
    <button class="local-primary" type="button" :disabled="busy" @click="refresh">
      {{ busy ? '正在刷新…' : '刷新本机档案 / 待同步副本' }}
    </button>
  </section>
</template>
<style scoped>
.archive-paths {
  display: grid;
  grid-template-columns: 140px minmax(0, 1fr);
  gap: 16px;
  font-size: 14px;
}
.archive-paths dt {
  color: #857d85;
}
.archive-paths dd {
  margin: 0;
  overflow-wrap: anywhere;
  user-select: all;
}
@media (max-width: 600px) {
  .archive-paths {
    grid-template-columns: 1fr;
    gap: 10px;
  }
}
</style>
