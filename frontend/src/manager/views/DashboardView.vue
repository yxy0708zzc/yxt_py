<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  manageApi,
  type ManageApplication,
  type ManageOrganization,
  type ManageOverview,
} from '../api'
import { useManageStore } from '../stores'

const store = useManageStore()
const router = useRouter()
const data = ref<ManageOverview | null>(null)
const loading = ref(true)
const error = ref('')

const organizations = ref<ManageOrganization[]>([])
const form = reactive({ name: '', adminUsername: '', adminPassword: '', adminName: '' })
const creating = ref(false)
const notice = ref('')

const applications = ref<ManageApplication[]>([])
const appNames = reactive<Record<string, string>>({})
const appBusy = ref('')
const pendingApplications = computed(() =>
  applications.value.filter((item) => item.status === 'pending'),
)

const cards = [
  { key: 'users', label: '账号', hint: '全部用户' },
  { key: 'organizations', label: '组织', hint: '一级组织数' },
  { key: 'conversations', label: '对话', hint: '累计会话' },
  { key: 'documents', label: '文档', hint: '累计产出' },
] as const

async function loadOrganizations() {
  try {
    organizations.value = (await manageApi.organizations()).organizations
  } catch (e) {
    error.value = e instanceof Error ? e.message : '组织列表加载失败'
  }
}

async function loadApplications() {
  try {
    applications.value = (await manageApi.applications()).applications
    for (const item of applications.value) {
      if (!(item.id in appNames)) appNames[item.id] = item.name || ''
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '申请列表加载失败'
  }
}

async function refreshAll() {
  data.value = await manageApi.overview()
  await Promise.all([loadOrganizations(), loadApplications()])
}

async function reviewApplication(item: ManageApplication, approved: boolean) {
  if (appBusy.value) return
  appBusy.value = item.id
  notice.value = ''
  try {
    const result = await manageApi.reviewApplication(item.id, {
      approved,
      username: approved ? (appNames[item.id] || item.name).trim() : undefined,
    })
    notice.value = approved ? `已开通账号：${result.username}` : '已拒绝该申请'
    await refreshAll()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '审核失败'
  } finally {
    appBusy.value = ''
  }
}

async function submitOrganization() {
  if (creating.value) return
  notice.value = ''
  creating.value = true
  try {
    const result = await manageApi.createOrganization({
      name: form.name.trim(),
      adminUsername: form.adminUsername.trim(),
      adminPassword: form.adminPassword,
      adminName: form.adminName.trim(),
    })
    notice.value = `已创建「${result.org.name}」，管理员账号：${result.admin.username}`
    form.name = ''
    form.adminUsername = ''
    form.adminPassword = ''
    form.adminName = ''
    await refreshAll()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建组织失败'
  } finally {
    creating.value = false
  }
}

onMounted(async () => {
  const ok = await store.ensure()
  if (!ok) {
    await router.replace('/manage/login')
    return
  }
  try {
    data.value = await manageApi.overview()
    await Promise.all([loadOrganizations(), loadApplications()])
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <section class="manage-dashboard">
    <header>
      <h1>概览</h1>
      <p>当前平台管理员：{{ store.user?.username || '—' }}</p>
    </header>

    <p v-if="loading" class="manage-state">加载中…</p>
    <p v-else-if="error" class="manage-state is-error" role="alert">{{ error }}</p>

    <template v-else-if="data">
      <div class="manage-cards">
        <article v-for="card in cards" :key="card.key" class="manage-card">
          <span>{{ card.label }}</span>
          <strong>{{ data.counts[card.key] }}</strong>
          <small>{{ card.hint }}</small>
        </article>
      </div>

      <div class="manage-panels">
        <article class="manage-panel">
          <h2>待审核</h2>
          <ul>
            <li><span>账号申请</span><strong>{{ data.pending.application ?? 0 }}</strong></li>
            <li><span>资质审核</span><strong>{{ data.pending.qualification ?? 0 }}</strong></li>
            <li><span>案例审核</span><strong>{{ data.pending.case ?? 0 }}</strong></li>
          </ul>
        </article>
        <article class="manage-panel">
          <h2>当前配置</h2>
          <ul>
            <li><span>模型</span><strong>{{ data.settings.model }}</strong></li>
            <li><span>并发生成数</span><strong>{{ data.settings.concurrency }}</strong></li>
          </ul>
        </article>
      </div>

      <article class="manage-panel manage-apps">
        <h2>使用申请（{{ pendingApplications.length }}）</h2>
        <p class="manage-hint">
          通过后用申请人自填的密码建号，账号不属于任何组织；之后由组织管理员发邀请码，或直接在人员管理里分配部门。
        </p>
        <ul v-if="pendingApplications.length" class="manage-apps__list">
          <li v-for="item in pendingApplications" :key="item.id">
            <div class="manage-apps__info">
              <strong>{{ item.name }}</strong>
              <span>{{ item.organization || '—' }} · {{ item.phone || '—' }}</span>
            </div>
            <input v-model="appNames[item.id]" type="text" maxlength="64" placeholder="登录名" />
            <button
              type="button"
              :disabled="appBusy === item.id"
              @click="reviewApplication(item, true)"
            >
              通过
            </button>
            <button
              type="button"
              class="is-ghost"
              :disabled="appBusy === item.id"
              @click="reviewApplication(item, false)"
            >
              拒绝
            </button>
          </li>
        </ul>
        <p v-else class="manage-orgs__empty">暂无待审申请。新成员在网站「申请使用」提交后会出现在这里。</p>
      </article>

      <article class="manage-panel manage-orgs">
        <h2>组织</h2>
        <p class="manage-hint">新建组织会同时创建该组织的管理员账号，建好即可登录，不需要走申请审批。</p>
        <form class="manage-form" @submit.prevent="submitOrganization">
          <input v-model="form.name" type="text" maxlength="64" placeholder="组织名称" required />
          <input
            v-model="form.adminUsername"
            type="text"
            maxlength="64"
            placeholder="管理员登录名"
            required
          />
          <input
            v-model="form.adminPassword"
            type="password"
            placeholder="初始密码（至少 6 位）"
            required
          />
          <input v-model="form.adminName" type="text" maxlength="40" placeholder="管理员姓名（可选）" />
          <button type="submit" :disabled="creating">{{ creating ? '创建中…' : '创建组织' }}</button>
        </form>
        <p v-if="notice" class="manage-hint is-ok">{{ notice }}</p>
        <ul class="manage-orgs__list">
          <li v-for="org in organizations" :key="org.id">
            <span>{{ org.name }}</span>
            <span class="manage-orgs__meta">
              {{ org.adminUsername || '—' }} · {{ org.members }} 人 · {{ org.units }} 个部门
            </span>
          </li>
          <li v-if="!organizations.length" class="manage-orgs__empty">还没有组织</li>
        </ul>
      </article>
    </template>
  </section>
</template>

<style scoped>
.manage-dashboard header {
  margin-bottom: 18px;
}
.manage-dashboard h1 {
  margin: 0;
  font-size: 22px;
}
.manage-dashboard header p {
  margin: 4px 0 0;
  color: #8a8589;
  font-size: 13px;
}
.manage-state {
  color: #8a8589;
  font-size: 14px;
}
.manage-state.is-error {
  color: #c94f63;
}
.manage-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 14px;
}
.manage-card {
  background: #fff;
  border-radius: 12px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.manage-card span {
  color: #8a8589;
  font-size: 13px;
}
.manage-card strong {
  font-size: 26px;
}
.manage-card small {
  color: #b3aaaF;
  font-size: 12px;
}
.manage-panels {
  margin-top: 18px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 14px;
}
.manage-panel {
  background: #fff;
  border-radius: 12px;
  padding: 16px;
}
.manage-panel h2 {
  margin: 0 0 10px;
  font-size: 15px;
}
.manage-panel ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.manage-panel li {
  display: flex;
  justify-content: space-between;
  padding: 7px 0;
  border-bottom: 1px solid #f2eef0;
  font-size: 14px;
}
.manage-panel li:last-child {
  border-bottom: none;
}
.manage-hint {
  margin: 0 0 10px;
  color: #8a8589;
  font-size: 12px;
  line-height: 1.6;
}
.manage-hint.is-ok {
  color: #2f8f5b;
  margin-top: 10px;
}
.manage-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}
.manage-form input {
  border: 1px solid #e6dfe2;
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  min-width: 0;
}
.manage-form button {
  border: none;
  border-radius: 8px;
  padding: 8px 14px;
  background: #2c2530;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.manage-form button:disabled {
  opacity: 0.6;
  cursor: default;
}
.manage-orgs {
  margin-top: 14px;
}
.manage-apps__list {
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.manage-apps__list li {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 0;
  border-bottom: 1px solid #f2eef0;
}
.manage-apps__list li:last-child {
  border-bottom: none;
}
.manage-apps__info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 150px;
  flex: 1;
}
.manage-apps__info span {
  color: #8a8589;
  font-size: 12px;
}
.manage-apps__list input {
  width: 140px;
  border: 1px solid #e6dfe2;
  border-radius: 8px;
  padding: 7px 10px;
  font-size: 13px;
}
.manage-apps__list button {
  border: none;
  border-radius: 8px;
  padding: 7px 12px;
  background: #2c2530;
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}
.manage-apps__list button.is-ghost {
  background: #f4eef0;
  color: #6b626a;
}
.manage-apps__list button:disabled {
  opacity: 0.6;
  cursor: default;
}
.manage-orgs__list {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}
.manage-orgs__list li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid #f2eef0;
  font-size: 14px;
}
.manage-orgs__list li:last-child {
  border-bottom: none;
}
.manage-orgs__meta {
  color: #8a8589;
  font-size: 12px;
}
.manage-orgs__empty {
  color: #8a8589;
  font-size: 13px;
}
</style>
