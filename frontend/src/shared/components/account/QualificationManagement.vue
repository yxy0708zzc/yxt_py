<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import {
  LocalAuthError,
  localAuthRequest,
  type QualificationRequest,
  type QualifiedCommunity,
} from '../../api/localAuth'
import { useAuthStore } from '../../stores/auth'
import type { AuthUser } from '../../types/cases'
const emit = defineEmits<{ updated: [] }>()
const auth = useAuthStore()
const requests = ref<QualificationRequest[]>([]),
  users = ref<AuthUser[]>([]),
  communities = ref<QualifiedCommunity[]>([])
const current = ref<QualificationRequest | null>(null),
  communityId = ref(''),
  reason = ref(''),
  busy = ref(false),
  error = ref(''),
  notice = ref('')
let timer: ReturnType<typeof setInterval>
let disposed = false, loadRevision = 0
const labels = {
  unverified: '未核验',
  pending: '待管理员核验',
  approved: '核验通过',
  rejected: '核验未通过',
}
async function load() {
  const revision = ++loadRevision
  try {
    const [q, u, c] = await Promise.all([
      localAuthRequest<{ requests: QualificationRequest[] }>('admin/qualifications'),
      localAuthRequest<{ users: AuthUser[] }>('admin/accounts'),
      localAuthRequest<{ communities: QualifiedCommunity[] }>('qualification/communities'),
    ])
    if (disposed || revision !== loadRevision) return
    requests.value = q.requests
    users.value = u.users
    communities.value = c.communities
    if (!current.value) error.value = ''
  } catch (cause) {
    if (!disposed && revision === loadRevision) error.value = cause instanceof Error ? cause.message : '核验记录读取失败'
  }
}
onMounted(() => {
  void load()
  timer = setInterval(() => {
    void load()
  }, 15000)
})
onBeforeUnmount(() => { disposed = true; loadRevision++; clearInterval(timer) })
function open(item: QualificationRequest) {
  current.value = item
  communityId.value = item.community_id
  reason.value = ''
  error.value = ''
}
async function submit(status: 'approved' | 'rejected') {
  if (busy.value || !current.value) return
  const request = current.value
  busy.value = true
  error.value = ''
  try {
    await localAuthRequest('admin/qualification/review', {
      id: request.id,
      status,
      communityId: communityId.value,
      reason: reason.value,
    })
    notice.value = `${request.username}的资质${status === 'approved' ? '核验已通过' : '核验未通过'}。`
    current.value = null
    await load()
    await auth.verifySession()
    emit('updated')
  } catch (cause) {
    if (
      cause instanceof LocalAuthError &&
      cause.status === 409 &&
      /申请不存在或已经处理/.test(cause.message)
    ) {
      current.value = null
      notice.value = '申请已由管理员处理，已刷新最新审核状态，无需重复操作。'
      await load()
      emit('updated')
      return
    }
    error.value = cause instanceof Error ? cause.message : '核验失败'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="local-account-section">
    <h2>管理员 · 资质核验</h2>
    <button type="button" @click="load">刷新资质申请</button>
    <p class="local-muted">
      账户开通不等于资质核验。只有核验通过的账户可以上传案例、点亮管理员绑定的本人社区。
    </p>
    <p v-if="notice" class="local-success" role="status">{{ notice }}</p>
    <p v-if="error && !current" class="local-error" role="alert">{{ error }}</p>
    <div class="qualification-status-list">
      <span v-for="user in users" :key="user.id"
        >{{ user.username }}：{{ labels[user.qualification || 'unverified'] }}</span
      >
    </div>
    <p v-if="!requests.length">目前没有资质核验申请。</p>
    <article v-for="item in requests" :key="item.id" class="local-account-row">
      <div>
        <strong>{{ item.username }}申请资质核验</strong>
        <p>
          {{ item.information.name }} · {{ item.information.organization }} ·
          {{ item.information.phone }} · {{ item.information.email }}
        </p>
        <small
          >{{ communities.find((c) => c.id === item.community_id)?.name || item.community_id }} ·
          {{ labels[item.status] }} · {{ new Date(item.created_at).toLocaleString() }}</small
        >
        <p v-if="item.reason">核验说明：{{ item.reason }}</p>
      </div>
      <button
        v-if="item.status === 'pending'"
        class="local-primary"
        type="button"
        @click="open(item)"
      >
        核验资质
      </button>
    </article>
    <Teleport to="body"
      ><div v-if="current" class="local-dialog-backdrop">
        <section class="local-dialog" role="dialog" aria-modal="true" aria-label="管理员资质核验">
          <button
            class="local-dialog-close"
            type="button"
            :disabled="busy"
            aria-label="关闭"
            @click="current = null"
          >
            ×
          </button>
          <h2>核验{{ current.username }}的资质</h2>
          <p>{{ current.information.name }} · {{ current.information.organization }}</p>
          <form class="local-account-form" @submit.prevent="submit('approved')">
            <label
              >核验后绑定社区<select v-model="communityId" required>
                <option v-for="community in communities" :key="community.id" :value="community.id">
                  {{ community.name }}（{{ community.regionCode }}）
                </option>
              </select></label
            ><label>核验说明<textarea v-model.trim="reason" maxlength="500" /></label>
            <p v-if="error" class="local-error" role="alert">{{ error }}</p>
            <div class="local-dialog-actions">
              <button class="local-primary" type="submit" :disabled="busy">核验通过</button
              ><button type="button" :disabled="busy" @click="submit('rejected')">不通过</button
              ><button type="button" :disabled="busy" @click="current = null">取消</button>
            </div>
          </form>
        </section>
      </div></Teleport
    >
  </section>
</template>
<style scoped>
.qualification-status-list {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin: 22px 0;
}
.qualification-status-list span {
  font-size: 13px;
  padding: 8px 12px;
  background: white;
  border: 1px solid #eee7eb;
  border-radius: 999px;
}
</style>
