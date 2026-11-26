<script setup lang="ts">
// 案例详情：摘要四段 + 案例信息侧卡 + 分节正文（设计稿"案例库-详情"）
// 状态覆盖：加载中 / 成功 / 404 缺失态 / 401 未登录（深链接直达的游客）/ 失败重试
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { casesApi } from '../../shared/api/cases'
import AuthPromptModal from '../../shared/components/cases/AuthPromptModal.vue'
import type { CaseDetail } from '../../shared/types/cases'
import { ApiError } from '../../shared/types/cases'
import { renderMarkdown } from '../../shared/utils/markdown'
import { formatRegionFull } from '../../shared/utils/region'
import { listReturnDestination } from '../../shared/utils/navigationFlow'

const route = useRoute()
const router = useRouter()

const detail = ref<CaseDetail | null>(null)
const loading = ref(true)
const notFound = ref(false)
const needLogin = ref(false)
const error = ref<string | null>(null)
const loginOpen = ref(false)

const id = computed(() => String(route.params.id ?? ''))
let loadRevision = 0
onBeforeUnmount(() => {
  loadRevision++
})

async function load() {
  const revision = ++loadRevision
  loading.value = true
  notFound.value = false
  needLogin.value = false
  error.value = null
  detail.value = null
  try {
    const data = await casesApi.getCase(id.value)
    if (revision === loadRevision) detail.value = data
  } catch (e) {
    if (revision !== loadRevision) return
    if (e instanceof ApiError && e.status === 401) {
      needLogin.value = true
      loginOpen.value = true
    } else if (e instanceof ApiError && e.status === 404) {
      notFound.value = true
    } else {
      error.value = e instanceof Error ? e.message : '加载失败'
    }
  } finally {
    if (revision === loadRevision) loading.value = false
  }
}

onMounted(load)
watch(id, load)

const bodyHtml = computed(() => (detail.value ? renderMarkdown(detail.value.body) : ''))

const regionText = computed(() => {
  if (!detail.value) return ''
  const d = detail.value
  return formatRegionFull(d.province, d.city, d.district)
})

const statusText = computed(() => {
  if (!detail.value) return ''
  return detail.value.status === 'approved'
    ? '通过-公共展出'
    : detail.value.status === 'pending'
      ? '审核中'
      : '未通过'
})

/** 返回案例库：历史中有列表页则回退（还原筛选条件），否则回默认列表 */
function goBack() {
  if (typeof route.query.returnTo === 'string') {
    void router.replace(listReturnDestination(route.query.returnTo))
    return
  }
  const back = router.options.history.state.back
  if (
    typeof back === 'string' &&
    ['/cases', '/profile', '/my/cases'].includes(back.split(/[?#]/)[0] || '')
  )
    router.back()
  else router.push({ name: 'cases' })
}

const SUMMARY_SECTIONS: { key: keyof CaseDetail; label: string }[] = [
  { key: 'summary_background', label: '背景' },
  { key: 'summary_approach', label: '做法' },
  { key: 'summary_outcome', label: '成效' },
  { key: 'summary_reusable', label: '可复用经验' },
]
</script>

<template>
  <section class="case-detail page-container">
    <button type="button" class="case-detail__back" @click="goBack">← 返回案例库</button>

    <!-- 加载骨架 -->
    <div v-if="loading" class="case-detail__skeleton" aria-busy="true">
      <div class="sk sk--title" />
      <div class="sk sk--meta" />
      <div class="sk sk--para" />
      <div class="sk sk--para" />
      <div class="sk sk--para sk--short" />
    </div>

    <!-- 404 缺失态 -->
    <div v-else-if="notFound" class="case-detail__state">
      <p class="case-detail__state-title">案例不存在或未公开</p>
      <p class="case-detail__state-desc">该案例可能已被删除、未通过审核，或链接有误。</p>
      <RouterLink class="case-detail__state-action" to="/cases">回到案例库</RouterLink>
    </div>

    <!-- 401 未登录态（深链接直达的游客） -->
    <div v-else-if="needLogin" class="case-detail__state">
      <p class="case-detail__state-title">登录后查看正文</p>
      <p class="case-detail__state-desc">案例正文仅向注册用户开放。</p>
      <button type="button" class="case-detail__state-action" @click="loginOpen = true">
        去登录
      </button>
    </div>

    <!-- 其他失败 -->
    <div v-else-if="error" class="case-detail__state" role="alert">
      <p class="case-detail__state-title">加载失败</p>
      <p class="case-detail__state-desc">{{ error }}</p>
      <button type="button" class="case-detail__state-action" @click="load">重试</button>
    </div>

    <!-- 正文 -->
    <template v-else-if="detail">
      <header class="case-detail__header">
        <h1 class="case-detail__title">{{ detail.title }}</h1>
        <p class="case-detail__meta">
          <span class="case-detail__region">{{ regionText }}</span>
          <span class="case-detail__category">{{ detail.category }}</span>
        </p>
      </header>

      <div class="case-detail__layout">
        <div class="case-detail__main">
          <!-- 摘要四段（设计稿：背景/做法/成效/可复用经验） -->
          <section class="case-summary" aria-label="案例摘要">
            <p v-for="s in SUMMARY_SECTIONS" :key="s.key" class="case-summary__row">
              <strong class="case-summary__label">{{ s.label }}：</strong>{{ detail[s.key] }}
            </p>
          </section>

          <!-- 分节正文 -->
          <article class="case-body" aria-label="案例正文" v-html="bodyHtml" />
        </div>

        <!-- 案例信息侧卡 -->
        <aside class="case-info" aria-label="案例信息">
          <h2 class="case-info__title">案例信息</h2>
          <dl class="case-info__list">
            <div class="case-info__row">
              <dt>地区</dt>
              <dd>{{ regionText }}</dd>
            </div>
            <div class="case-info__row">
              <dt>类型</dt>
              <dd>{{ detail.category }}</dd>
            </div>
            <div class="case-info__row">
              <dt>状态</dt>
              <dd>{{ statusText }}</dd>
            </div>
            <div class="case-info__row">
              <dt>来源</dt>
              <dd>{{ detail.source }}</dd>
            </div>
          </dl>
          <div v-if="detail.tags.length" class="case-info__tags">
            <span v-for="t in detail.tags" :key="t" class="case-info__tag">{{ t }}</span>
          </div>
        </aside>
      </div>
    </template>

    <AuthPromptModal :open="loginOpen" @close="loginOpen = false" @success="load" />
  </section>
</template>

<style scoped>
.case-detail {
  padding-block: 48px 96px;
}

.case-detail__back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 48px;
  padding: 8px 0;
  border: none;
  color: var(--color-ink);
  font-size: 15px;
  background: transparent;
  cursor: pointer;
}

.case-detail__back:hover {
  color: var(--color-brand);
}

.case-detail__header {
  max-width: 860px;
  margin: 0 auto 56px;
  text-align: center;
}

.case-detail__title {
  margin: 0 0 20px;
  font-size: 38px;
  font-weight: 650;
  line-height: 1.35;
}

.case-detail__meta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  margin: 0;
  color: var(--color-brand);
  font-size: 15px;
  font-weight: 600;
}

.case-detail__layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 64px;
  align-items: start;
}

.case-summary {
  margin-bottom: 48px;
  padding-bottom: 40px;
  border-bottom: 1px solid var(--color-border);
}

.case-summary__row {
  margin: 0 0 14px;
  font-size: 15px;
  line-height: 1.9;
}

.case-summary__label {
  font-weight: 700;
}

.case-body :deep(h2) {
  margin: 44px 0 18px;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.5;
}

.case-body :deep(h3) {
  margin: 30px 0 14px;
  font-size: 18px;
  font-weight: 700;
}

.case-body :deep(p) {
  margin: 0 0 18px;
  font-size: 16px;
  line-height: 2;
}

.case-body :deep(ul),
.case-body :deep(ol) {
  margin: 0 0 18px;
  padding-left: 24px;
  font-size: 16px;
  line-height: 2;
}

.case-info {
  position: sticky;
  top: calc(var(--header-height) + 24px);
  padding: 28px;
  border-radius: 16px;
  background: #faf8f8;
}

.case-info__title {
  margin: 0 0 20px;
  font-size: 18px;
  font-weight: 700;
}

.case-info__list {
  margin: 0;
}

.case-info__row {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding-block: 13px;
  border-bottom: 1px solid #ece9ea;
  font-size: 14px;
}

.case-info__row:last-child {
  border-bottom: none;
}

.case-info__row dt {
  flex: none;
  color: var(--color-muted);
}

.case-info__row dd {
  margin: 0;
  font-weight: 600;
  text-align: right;
}

.case-info__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 18px;
}

.case-info__tag {
  padding: 4px 12px;
  border-radius: 999px;
  color: var(--color-muted);
  font-size: 12px;
  background: #f0eded;
}

.case-detail__state {
  padding: 96px 24px;
  text-align: center;
}

.case-detail__state-title {
  margin: 0 0 12px;
  font-size: 22px;
  font-weight: 700;
}

.case-detail__state-desc {
  margin: 0 0 28px;
  color: var(--color-muted);
  font-size: 14px;
}

.case-detail__state-action {
  display: inline-block;
  padding: 12px 40px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  font-size: 14px;
  text-decoration: none;
  background: var(--color-brand);
  cursor: pointer;
}

.case-detail__state-action:hover {
  background: var(--color-brand-dark);
}

.case-detail__skeleton {
  max-width: 860px;
  margin: 0 auto;
}

.sk {
  margin-bottom: 18px;
  border-radius: 8px;
  background: linear-gradient(90deg, #f0eeee 25%, #e6e3e4 50%, #f0eeee 75%);
  background-size: 200% 100%;
  animation: shimmer 1.2s infinite;
}

.sk--title {
  width: 70%;
  height: 42px;
  margin-inline: auto;
}

.sk--meta {
  width: 30%;
  height: 16px;
  margin: 24px auto 56px;
}

.sk--para {
  height: 16px;
}

.sk--short {
  width: 55%;
}

@keyframes shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

@media (max-width: 900px) {
  .case-detail__layout {
    grid-template-columns: 1fr;
    gap: 40px;
  }

  .case-info {
    position: static;
    order: -1;
  }
}

@media (max-width: 480px) {
  .case-detail__title {
    font-size: 26px;
  }

  .case-detail__back {
    margin-bottom: 32px;
  }
}
</style>
