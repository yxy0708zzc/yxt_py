<script setup lang="ts">
// 个人案例管理面板（设计稿"个人中心-个人案例管理"）
// 自足组件：个人中心页（about-profile 组）可直接嵌入本面板；本模块也用它组成 /my/cases 页面。
import { computed, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { casesApi } from '../../api/cases'
import type { CaseListItem, MyCaseListResult } from '../../types/cases'
import { formatRegionShort } from '../../utils/region'
import emptyMascot from '../../assets/figma/empty-mascot.png'
import offlineMascot from '../../assets/figma/offline-mascot.png'
import CaseStatusBadge from './CaseStatusBadge.vue'
import { usePageDraft } from '../../utils/pageDraft'

const router = useRouter()
const route = useRoute()

withDefaults(
  defineProps<{
    showPrimaryAction?: boolean
  }>(),
  {
    showPrimaryAction: true,
  },
)

type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected'

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '审核中' },
  { key: 'approved', label: '已通过' },
  { key: 'rejected', label: '未通过' },
]

const filterDraft = usePageDraft('my-cases-filter', () => ({ status: 'all' as StatusFilter }))
const status = toRef(filterDraft.form, 'status')
const result = ref<MyCaseListResult | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)

const rejectViewItem = ref<CaseListItem | null>(null)
const polishHint = ref(false)
let loadRevision = 0
onBeforeUnmount(() => {
  loadRevision++
})

async function load() {
  const revision = ++loadRevision
  loading.value = true
  error.value = null
  try {
    const data = await casesApi.listMyCases(status.value, 1, 50)
    if (revision === loadRevision) result.value = data
  } catch (e) {
    if (revision === loadRevision) error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    if (revision === loadRevision) loading.value = false
  }
}

onMounted(load)
watch(status, load)

function switchStatus(s: StatusFilter) {
  if (s === status.value) return
  status.value = s
}

const counts = computed(
  () => result.value?.counts ?? { all: 0, pending: 0, approved: 0, rejected: 0 },
)

function countOf(key: StatusFilter): number | null {
  return result.value ? counts.value[key] : null
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months} 个月前`
  return `${Math.floor(months / 12)} 年前`
}

function metaLine(item: CaseListItem): string {
  return `${item.category} · ${formatRegionShort(item.province, item.city, '·')} · 更新于 ${relativeTime(item.updated_at)}`
}

function viewPublic(item: CaseListItem) {
  router.push({ name: 'case-detail', params: { id: item.id }, query: { returnTo: route.fullPath } })
}

function edit(item: CaseListItem) {
  router.push({ name: 'case-upload', query: { edit: item.id, returnTo: route.fullPath } })
}

function create() {
  router.push({ name: 'case-upload', query: { returnTo: route.fullPath } })
}

/** AI 润色（P3.5 占位：接口与归属待确认 plan Q6，拟接 AI 服务 :8000） */
function polish() {
  polishHint.value = true
}
</script>

<template>
  <div class="my-cases">
    <!-- 状态筛选胶囊（带计数） + 操作区 -->
    <div class="my-cases__toolbar">
      <div class="my-cases__tabs" role="tablist">
        <button
          v-for="t in STATUS_TABS"
          :key="t.key"
          type="button"
          role="tab"
          class="my-cases__tab"
          :class="{ 'my-cases__tab--active': status === t.key }"
          :aria-selected="status === t.key"
          @click="switchStatus(t.key)"
        >
          {{ t.label }}<template v-if="countOf(t.key) !== null"> {{ countOf(t.key) }}</template>
        </button>
      </div>
      <div v-if="showPrimaryAction" class="my-cases__actions">
        <button type="button" class="my-cases__polish" @click="polish">AI 润色</button>
        <button type="button" class="my-cases__create" @click="create">新建我的案例</button>
      </div>
    </div>

    <!-- 加载中 -->
    <div v-if="loading" class="my-cases__state" aria-busy="true">加载中…</div>

    <!-- 失败 -->
    <div v-else-if="error" class="my-cases__state" role="alert">
      <img class="my-cases__state-image" :src="offlineMascot" alt="网络连接异常" />
      <h3>网络出问题啦~</h3>
      <p>{{ error }}</p>
      <button type="button" class="my-cases__retry" @click="load">重试</button>
    </div>

    <!-- 空状态（设计稿"个人中心-个人案例为空"：什么都没有~~~） -->
    <div v-else-if="!result || result.data.length === 0" class="my-cases__empty">
      <img class="my-cases__empty-icon" :src="emptyMascot" alt="暂无个人案例" />
      <p class="my-cases__empty-text">什么都没有~~~</p>
      <button type="button" class="my-cases__create" @click="create">新建我的第一个案例</button>
    </div>

    <!-- 案例行 -->
    <ul v-else class="my-cases__list">
      <li v-for="item in result.data" :key="item.id" class="my-cases__row">
        <CaseStatusBadge :status="item.status" />
        <div class="my-cases__info">
          <p class="my-cases__title">{{ item.title }}</p>
          <p class="my-cases__meta">{{ metaLine(item) }}</p>
        </div>
        <div class="my-cases__row-actions">
          <button
            v-if="item.status === 'approved'"
            type="button"
            class="my-cases__btn"
            @click="viewPublic(item)"
          >
            查看
          </button>
          <button
            v-if="item.status === 'rejected'"
            type="button"
            class="my-cases__btn"
            @click="rejectViewItem = item"
          >
            查看驳回意见
          </button>
          <button type="button" class="my-cases__btn" @click="edit(item)">编辑</button>
        </div>
      </li>
    </ul>

    <!-- 驳回意见弹窗 -->
    <Teleport to="body">
      <div v-if="rejectViewItem" class="reject-modal__backdrop" @click.self="rejectViewItem = null">
        <div class="reject-modal" role="dialog" aria-modal="true" aria-label="驳回意见">
          <h3 class="reject-modal__title">驳回意见</h3>
          <p class="reject-modal__case">《{{ rejectViewItem.title }}》</p>
          <p class="reject-modal__reason">
            {{ rejectViewItem.reject_reason ?? '（未填写驳回意见）' }}
          </p>
          <div class="reject-modal__actions">
            <button
              type="button"
              class="reject-modal__edit"
              @click="rejectViewItem && edit(rejectViewItem)"
            >
              去修改
            </button>
            <button type="button" class="reject-modal__close" @click="rejectViewItem = null">
              关闭
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- AI 润色占位提示 -->
    <Teleport to="body">
      <div v-if="polishHint" class="reject-modal__backdrop" @click.self="polishHint = false">
        <div class="reject-modal" role="dialog" aria-modal="true" aria-label="AI 润色">
          <h3 class="reject-modal__title">AI 润色</h3>
          <p class="reject-modal__reason">
            AI 润色能力建设中：拟接入平台 AI
            服务（:8000），对案例正文进行结构化润色。接口与归属待确认（plan Q6），当前为占位实现。
          </p>
          <div class="reject-modal__actions">
            <button type="button" class="reject-modal__close" @click="polishHint = false">
              我知道了
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.my-cases__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.my-cases__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.my-cases__tab {
  min-height: 42px;
  padding: 8px 20px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-ink);
  font-size: 14px;
  background: var(--color-surface);
  cursor: pointer;
}

.my-cases__tab--active {
  border-color: var(--color-ink);
  color: #ffffff;
  background: var(--color-ink);
}

.my-cases__actions {
  display: flex;
  flex: none;
  gap: 12px;
}

.my-cases__polish {
  padding: 11px 26px;
  border: 1px solid var(--color-brand);
  border-radius: 999px;
  color: var(--color-brand);
  font-size: 14px;
  background: var(--color-surface);
  cursor: pointer;
}

.my-cases__polish:hover {
  background: #fdeef0;
}

.my-cases__create {
  padding: 11px 26px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  background: var(--color-brand);
  cursor: pointer;
}

.my-cases__create:hover {
  background: var(--color-brand-dark);
}

.my-cases__state {
  padding: 72px 0;
  color: var(--color-muted);
  text-align: center;
}

.my-cases__state-image,
.my-cases__empty-icon {
  display: block;
  width: 240px;
  max-width: 70%;
  height: auto;
  margin: 0 auto 12px;
}

.my-cases__state h3 {
  margin: 0 0 8px;
  color: var(--color-ink);
  font-family: var(--serif);
  font-size: 20px;
}

.my-cases__retry {
  margin-top: 12px;
  padding: 9px 28px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  background: var(--color-brand);
  cursor: pointer;
}

.my-cases__empty {
  padding: 88px 0;
  text-align: center;
}

.my-cases__empty-text {
  margin: 0 0 28px;
  color: var(--color-muted);
  font-size: 16px;
}

.my-cases__list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.my-cases__row {
  display: flex;
  min-height: 94px;
  align-items: center;
  gap: 20px;
  padding: 20px 24px;
  border: 1px solid var(--color-border);
  border-radius: 20px;
}

.my-cases__info {
  min-width: 0;
  flex: 1;
}

.my-cases__title {
  margin: 0 0 6px;
  overflow: hidden;
  font-size: 18px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.my-cases__meta {
  margin: 0;
  color: var(--color-muted);
  font-size: 13px;
}

.my-cases__row-actions {
  display: flex;
  flex: none;
  gap: 10px;
}

.my-cases__btn {
  min-height: 40px;
  padding: 7px 20px;
  border: none;
  border-radius: 999px;
  color: var(--color-ink);
  font-size: 13px;
  background: #f3f1f2;
  cursor: pointer;
  white-space: nowrap;
}

.my-cases__btn:hover {
  background: #e9e6e7;
}

.reject-modal__backdrop {
  position: fixed;
  z-index: 100;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgb(23 20 21 / 0.45);
}

.reject-modal {
  width: min(460px, 100%);
  padding: 32px;
  border-radius: 18px;
  background: var(--color-surface);
  box-shadow: 0 24px 64px rgb(23 20 21 / 0.22);
}

.reject-modal__title {
  margin: 0 0 8px;
  font-size: 19px;
  font-weight: 700;
}

.reject-modal__case {
  margin: 0 0 16px;
  color: var(--color-muted);
  font-size: 14px;
}

.reject-modal__reason {
  margin: 0 0 24px;
  padding: 16px;
  border-radius: 10px;
  color: var(--color-ink);
  font-size: 14px;
  line-height: 1.8;
  background: #faf8f8;
}

.reject-modal__actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}

.reject-modal__edit {
  padding: 10px 28px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  background: var(--color-brand);
  cursor: pointer;
}

.reject-modal__close {
  padding: 10px 28px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-ink);
  background: var(--color-surface);
  cursor: pointer;
}

@media (max-width: 768px) {
  .my-cases__toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .my-cases__actions {
    justify-content: flex-end;
  }

  .my-cases__row {
    flex-wrap: wrap;
  }

  .my-cases__row-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
