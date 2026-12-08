<script setup lang="ts">
// 审核中心：使用申请 / 资质核验 / 用户案例，三类待办集中在这里。
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Inbox } from 'lucide-vue-next'
import { manageApi, type ManageApplication, type ManageQualification, type ManageUserCase } from '../api'

type TabKey = 'applications' | 'qualifications' | 'cases'
const route = useRoute()
const router = useRouter()

const TABS: { key: TabKey; label: string; hint: string }[] = [
  { key: 'applications', label: '使用申请', hint: '开户审批' },
  { key: 'qualifications', label: '资质核验', hint: '社区工作资质' },
  { key: 'cases', label: '案例审核', hint: '用户投稿' },
]

function tabFromQuery(value: unknown): TabKey {
  return value === 'qualifications' || value === 'cases' ? value : 'applications'
}

const tab = ref<TabKey>(tabFromQuery(route.query.tab))
const loading = ref(false)
const error = ref('')
const notice = ref('')
const busyId = ref('')

const applications = ref<ManageApplication[]>([])
const qualifications = ref<ManageQualification[]>([])
const cases = ref<ManageUserCase[]>([])
const appNames = reactive<Record<string, string>>({})
const reasons = reactive<Record<string, string>>({})
const expandedCase = ref('')

const counts = computed<Record<TabKey, number>>(() => ({
  applications: applications.value.filter((item) => item.status === 'pending').length,
  qualifications: qualifications.value.filter((item) => item.status === 'pending').length,
  cases: cases.value.filter((item) => item.status === 'pending').length,
}))

const pendingCount = computed(() => counts.value.applications + counts.value.qualifications + counts.value.cases)

function switchTab(next: TabKey) {
  if (next === tab.value) return
  tab.value = next
  void router.replace({ query: { ...route.query, tab: next } })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [apps, quals, userCases] = await Promise.all([
      manageApi.applications(),
      manageApi.qualifications(),
      manageApi.cases(),
    ])
    applications.value = apps.applications
    qualifications.value = quals.qualifications
    cases.value = userCases.cases
    for (const item of applications.value) {
      if (!(item.id in appNames)) appNames[item.id] = item.name || ''
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function reviewApplication(item: ManageApplication, approved: boolean) {
  if (busyId.value) return
  busyId.value = item.id
  notice.value = ''
  try {
    const result = await manageApi.reviewApplication(item.id, {
      approved,
      username: approved ? (appNames[item.id] || item.name).trim() : undefined,
      reason: approved ? undefined : reasons[item.id]?.trim(),
    })
    notice.value = approved ? `已开通账号：${result.username}` : '已拒绝该申请'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '审核失败'
  } finally {
    busyId.value = ''
  }
}

async function reviewQualification(item: ManageQualification, approved: boolean) {
  if (busyId.value) return
  busyId.value = item.id
  notice.value = ''
  try {
    await manageApi.reviewQualification(item.id, {
      approved,
      reason: approved ? undefined : reasons[item.id]?.trim(),
    })
    notice.value = approved ? `已通过「${item.name}」的资质核验` : '已驳回资质申请'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '审核失败'
  } finally {
    busyId.value = ''
  }
}

async function reviewCase(item: ManageUserCase, approved: boolean) {
  if (busyId.value) return
  busyId.value = item.id
  notice.value = ''
  try {
    await manageApi.reviewCase(item.id, {
      approved,
      reason: approved ? undefined : reasons[item.id]?.trim(),
    })
    notice.value = approved ? '案例已通过并进入公共案例库' : '案例已驳回'
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '审核失败'
  } finally {
    busyId.value = ''
  }
}

function infoRows(information: Record<string, unknown>) {
  return Object.entries(information)
    .filter(([key, value]) => key !== 'name' && key !== 'passwordHash' && String(value ?? '').trim())
    .map(([key, value]) => ({ key: INFO_LABEL[key] || key, value: String(value) }))
}

function caseText(item: ManageUserCase, key: string) {
  return String(item.payload[key] ?? '')
}

const STATUS_LABEL: Record<string, string> = {
  pending: '待处理',
  approved: '已通过',
  rejected: '已驳回',
}

const INFO_LABEL: Record<string, string> = {
  community: '所在社区',
  position: '岗位职务',
  workYears: '工作年限',
  phone: '联系电话',
  email: '邮箱',
  reason: '申请说明',
  source: '来源',
}

function statusLabel(status: string) {
  return STATUS_LABEL[status] || status
}

function preview(item: ManageUserCase) {
  const body = caseText(item, 'body')
    .replace(/[#*>`]/g, ' ')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
  return body.trim() || '（没有正文）'
}

function time(value: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

onMounted(load)
</script>

<template>
  <section class="reviews">
    <header class="reviews__head">
      <div>
        <h1>审核中心</h1>
        <p>待处理 {{ pendingCount }} 项 · 通过后立即对用户生效</p>
      </div>
      <button type="button" class="reviews__refresh" :disabled="loading" @click="load">
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </header>

    <nav class="reviews__tabs" role="tablist">
      <button
        v-for="item in TABS"
        :key="item.key"
        type="button"
        role="tab"
        :aria-selected="tab === item.key"
        :class="{ 'is-active': tab === item.key }"
        @click="switchTab(item.key)"
      >
        <span class="reviews__tab-label">
          {{ item.label }}
          <em v-if="counts[item.key]">{{ counts[item.key] }}</em>
        </span>
        <small>{{ item.hint }}</small>
      </button>
    </nav>

    <p v-if="error" class="reviews__error" role="alert">{{ error }}</p>
    <p v-if="notice" class="reviews__ok">{{ notice }}</p>
    <p v-if="loading" class="reviews__state">加载中…</p>

    <!-- 使用申请 -->
    <template v-else-if="tab === 'applications'">
      <ul v-if="applications.length" class="reviews__list">
        <li v-for="item in applications" :key="item.id">
          <div class="reviews__row">
            <div class="reviews__who">
              <strong>{{ item.name }}</strong>
              <span>{{ item.organization || '未填写单位' }} · {{ item.phone || '无电话' }}</span>
              <span class="reviews__meta">{{ time(item.created_at) }}</span>
            </div>
            <span class="badge" :class="`badge--${item.status}`">{{ statusLabel(item.status) }}</span>
          </div>
          <div v-if="item.status === 'pending'" class="reviews__actions">
            <input v-model="appNames[item.id]" type="text" maxlength="64" placeholder="登录名" />
            <button type="button" :disabled="busyId === item.id" @click="reviewApplication(item, true)">
              通过并开户
            </button>
            <button
              type="button"
              class="is-ghost"
              :disabled="busyId === item.id"
              @click="reviewApplication(item, false)"
            >
              拒绝
            </button>
          </div>
          <p v-else-if="item.reason" class="reviews__reason">拒绝原因：{{ item.reason }}</p>
        </li>
      </ul>
      <div v-else class="reviews__empty">
        <Inbox :size="22" />
        <strong>暂无使用申请</strong>
        <span>用户在登录页提交开户申请后会出现在这里</span>
      </div>
    </template>

    <!-- 资质核验 -->
    <template v-else-if="tab === 'qualifications'">
      <ul v-if="qualifications.length" class="reviews__list">
        <li v-for="item in qualifications" :key="item.id">
          <div class="reviews__row">
            <div class="reviews__who">
              <strong>{{ item.name }}</strong>
              <span>{{ item.username }} · {{ item.communityName || '未选择社区' }}</span>
              <span class="reviews__meta">{{ time(item.createdAt) }}</span>
            </div>
            <span class="badge" :class="`badge--${item.status}`">{{ statusLabel(item.status) }}</span>
          </div>
          <dl v-if="infoRows(item.information).length" class="reviews__info">
            <div v-for="row in infoRows(item.information)" :key="row.key">
              <dt>{{ row.key }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>
          <div v-if="item.status === 'pending'" class="reviews__actions">
            <input v-model="reasons[item.id]" type="text" maxlength="120" placeholder="驳回原因（可选）" />
            <button type="button" :disabled="busyId === item.id" @click="reviewQualification(item, true)">
              通过
            </button>
            <button
              type="button"
              class="is-ghost"
              :disabled="busyId === item.id"
              @click="reviewQualification(item, false)"
            >
              驳回
            </button>
          </div>
          <p v-else-if="item.reason" class="reviews__reason">驳回原因：{{ item.reason }}</p>
        </li>
      </ul>
      <div v-else class="reviews__empty">
        <Inbox :size="22" />
        <strong>暂无资质申请</strong>
        <span>用户在个人中心提交资质材料后会出现在这里</span>
      </div>
    </template>

    <!-- 案例审核 -->
    <template v-else>
      <ul v-if="cases.length" class="reviews__list">
        <li v-for="item in cases" :key="item.id">
          <div class="reviews__row">
            <div class="reviews__who">
              <strong>{{ caseText(item, 'title') || '未命名案例' }}</strong>
              <span>
                {{ item.username }} · {{ caseText(item, 'province') }}{{ caseText(item, 'city') }} ·
                {{ caseText(item, 'category') || '未分类' }}
              </span>
              <span class="reviews__meta">{{ time(item.updatedAt) }}</span>
            </div>
            <span class="badge" :class="`badge--${item.status}`">{{ statusLabel(item.status) }}</span>
          </div>
          <p class="reviews__excerpt" :class="{ 'is-open': expandedCase === item.id }">
            {{ preview(item) }}
          </p>
          <button type="button" class="reviews__more" @click="expandedCase = expandedCase === item.id ? '' : item.id">
            {{ expandedCase === item.id ? '收起正文' : '展开正文' }}
          </button>
          <div v-if="item.status === 'pending'" class="reviews__actions">
            <input v-model="reasons[item.id]" type="text" maxlength="120" placeholder="驳回原因（可选）" />
            <button type="button" :disabled="busyId === item.id" @click="reviewCase(item, true)">
              通过并发布
            </button>
            <button type="button" class="is-ghost" :disabled="busyId === item.id" @click="reviewCase(item, false)">
              驳回
            </button>
          </div>
          <p v-else-if="item.reason" class="reviews__reason">驳回原因：{{ item.reason }}</p>
        </li>
      </ul>
      <div v-else class="reviews__empty">
        <Inbox :size="22" />
        <strong>暂无待审案例</strong>
        <span>用户提交的案例通过审核后会进入公共案例库</span>
      </div>
    </template>
  </section>
</template>

<style scoped>
.reviews__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.reviews__head h1 {
  margin: 0;
  font-size: 22px;
}
.reviews__head p {
  margin: 4px 0 0;
  color: #8a8589;
  font-size: 13px;
}
.reviews__refresh {
  padding: 7px 16px;
  border: 1px solid #e2dadd;
  border-radius: 8px;
  background: #fff;
  color: #4a4448;
  font-size: 13px;
  cursor: pointer;
}
.reviews__tabs {
  display: inline-flex;
  gap: 4px;
  margin-bottom: 16px;
  padding: 4px;
  border-radius: 12px;
  background: #ece7e9;
}
.reviews__tabs button {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 18px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: #5d565a;
  font-size: 13px;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.reviews__tab-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.reviews__tab-label em {
  min-width: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background: #8a1d26;
  color: #fff;
  font-size: 10.5px;
  font-style: normal;
  line-height: 16px;
  text-align: center;
}
.reviews__tabs button small {
  color: #a2948f;
  font-size: 11px;
}
.reviews__tabs button:hover {
  color: #2c2530;
}
.reviews__tabs button.is-active {
  background: #fff;
  color: #2c2530;
  box-shadow: 0 1px 3px rgba(44, 37, 48, 0.12);
}
.reviews__tabs button.is-active small {
  color: #8a8589;
}
.reviews__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(440px, 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.reviews__list > li {
  padding: 16px 18px;
  border-radius: 12px;
  background: #fff;
}
.reviews__row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.reviews__who {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.reviews__who strong {
  font-size: 15px;
}
.reviews__who span {
  color: #7d757a;
  font-size: 12px;
}
.reviews__meta {
  color: #b3aaaF !important;
  font-size: 11px !important;
}
.badge {
  flex-shrink: 0;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 11px;
}
.badge--pending {
  background: #fff4e5;
  color: #a86611;
}
.badge--approved {
  background: #e9f7ee;
  color: #2f8f5b;
}
.badge--rejected {
  background: #fdecef;
  color: #b5333f;
}
.reviews__info {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 6px 16px;
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #faf8f9;
}
.reviews__info div {
  display: flex;
  gap: 6px;
  font-size: 12px;
  min-width: 0;
}
.reviews__info dt {
  flex-shrink: 0;
  color: #a2948f;
}
.reviews__info dd {
  margin: 0;
  color: #4a4448;
  overflow: hidden;
  text-overflow: ellipsis;
}
.reviews__excerpt {
  display: -webkit-box;
  margin: 10px 0 0;
  color: #5d565a;
  font-size: 13px;
  line-height: 1.75;
  white-space: pre-wrap;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.reviews__excerpt.is-open {
  display: block;
  -webkit-line-clamp: unset;
  max-height: 320px;
  overflow: auto;
}
.reviews__more {
  margin-top: 6px;
  padding: 0;
  border: 0;
  background: none;
  color: #8a3b48;
  font-size: 12px;
  cursor: pointer;
}
.reviews__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  flex-wrap: wrap;
}
.reviews__actions input {
  flex: 1 1 180px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid #e6dfe2;
  border-radius: 8px;
  font-size: 13px;
}
.reviews__actions button {
  padding: 8px 16px;
  border: 0;
  border-radius: 8px;
  background: #2c2530;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.reviews__actions button.is-ghost {
  border: 1px solid #e2dadd;
  background: #fff;
  color: #7d3a45;
}
.reviews__actions button:disabled {
  opacity: 0.6;
  cursor: default;
}
.reviews__reason {
  margin: 10px 0 0;
  color: #b5333f;
  font-size: 12px;
}
.reviews__error {
  margin: 0 0 12px;
  color: #c94f63;
  font-size: 13px;
}
.reviews__ok {
  margin: 0 0 12px;
  color: #2f8f5b;
  font-size: 13px;
}
.reviews__state {
  padding: 28px 0;
  color: #8a8589;
  font-size: 13px;
}
.reviews__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 56px 20px;
  border-radius: 12px;
  background: #fff;
  color: #b3aaaf;
  text-align: center;
}
.reviews__empty strong {
  margin-top: 4px;
  color: #5d565a;
  font-size: 14px;
}
.reviews__empty span {
  font-size: 12px;
}
</style>
