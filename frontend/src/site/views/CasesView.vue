<script setup lang="ts">
// 公共案例库：分类筛选 + 关键词搜索 + 排序 + 双视图 + 分页
// 验收要点：URL query 为唯一事实源（翻页/切换视图不丢条件、分享链接可复现）；
// 游客可浏览列表，点击正文 → 登录拦截（契约 §0.3）。
import { LayoutGrid, List as ListIcon } from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AuthPromptModal from '../../shared/components/cases/AuthPromptModal.vue'
import CaseCard from '../../shared/components/cases/CaseCard.vue'
import CaseCategoryPills from '../../shared/components/cases/CaseCategoryPills.vue'
import CasePagination from '../../shared/components/cases/CasePagination.vue'
import CaseSearchBar from '../../shared/components/cases/CaseSearchBar.vue'
import CaseTable from '../../shared/components/cases/CaseTable.vue'
import { ALL_CATEGORY, CASE_CATEGORIES } from '../../shared/config/caseCategories'
import { isMockApi } from '../../shared/api/cases'
import { useAuthStore } from '../../shared/stores/auth'
import { useCasesStore } from '../../shared/stores/cases'
import type { CaseListItem, CaseSort, CaseViewMode } from '../../shared/types/cases'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const store = useCasesStore()
const { list, loading, error } = storeToRefs(store)
const isDemoData = isMockApi || import.meta.env.VITE_DEMO_DATA === 'true'

const PAGE_SIZES: Record<CaseViewMode, number> = { card: 12, list: 10 }

/** 视图内的完整查询状态（字段均已规整为必填；URL 是唯一事实源） */
interface ViewQuery {
  category: string
  q: string
  region_code: string
  sort: CaseSort
  page: number
  pageSize: number
  view: CaseViewMode
}

// ---------------------------------------------------------------------------
// URL query ↔ 查询状态（唯一事实源）
// ---------------------------------------------------------------------------

function first(v: unknown): string {
  return Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '')
}

const query = computed<ViewQuery>(() => {
  const category = first(route.query.category)
  const view: CaseViewMode = first(route.query.view) === 'list' ? 'list' : 'card'
  const sort: CaseSort = first(route.query.sort) === 'popular' ? 'popular' : 'latest'
  const page = Math.max(1, Number.parseInt(first(route.query.page), 10) || 1)
  return {
    category: category && category !== ALL_CATEGORY ? category : '',
    q: first(route.query.q),
    region_code: first(route.query.region),
    sort,
    page,
    view,
    pageSize: PAGE_SIZES[view],
  }
})

const category = computed({
  get: () => query.value.category || ALL_CATEGORY,
  set: (v) => patchQuery({ category: v === ALL_CATEGORY ? '' : v, page: 1 }),
})
const keyword = computed({
  get: () => query.value.q ?? '',
  set: (v) => patchQuery({ q: v, page: 1 }),
})
const sort = computed({
  get: () => query.value.sort,
  set: (v) => patchQuery({ sort: v, page: 1 }),
})
const view = computed({
  get: () => query.value.view,
  set: (v) => patchQuery({ view: v, page: 1 }),
})

function patchQuery(patch: Record<string, string | number>) {
  const next: Record<string, string> = {}
  const cur = query.value
  if (cur.category) next.category = cur.category
  if (cur.q) next.q = cur.q
  if (cur.region_code) next.region = cur.region_code
  if (cur.sort !== 'latest') next.sort = cur.sort
  if (cur.page > 1) next.page = String(cur.page)
  if (cur.view !== 'card') next.view = cur.view
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'page' && Number(v) <= 1) delete next.page
    else if (k === 'sort' && v === 'latest') delete next.sort
    else if (k === 'view' && v === 'card') delete next.view
    else if (v === '' || v === undefined) delete next[k]
    else next[k] = String(v)
  }
  router.push({ name: 'cases', query: next })
}

watch(
  query,
  (q) => {
    store.fetchList({
      category: q.category,
      q: q.q,
      region_code: q.region_code,
      sort: q.sort,
      page: q.page,
      pageSize: q.pageSize,
    })
  },
  { immediate: true },
)

onMounted(() => store.fetchCategories())

const categoryCounts = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {}
  for (const c of store.categories) map[c.name] = c.count
  return map
})

// ---------------------------------------------------------------------------
// 打开详情：游客拦截；登录用户直达（列表条件留在历史记录中，返回时自动还原）
// ---------------------------------------------------------------------------

const loginOpen = ref(false)
const pendingCaseId = ref<string | null>(null)

function openCase(item: CaseListItem) {
  if (!auth.isLoggedIn) {
    pendingCaseId.value = item.id
    loginOpen.value = true
    return
  }
  router.push({ name: 'case-detail', params: { id: item.id }, query: { returnTo: route.fullPath } })
}

function onLoginSuccess() {
  if (pendingCaseId.value) {
    router.push({ name: 'case-detail', params: { id: pendingCaseId.value } })
    pendingCaseId.value = null
  }
}

// ---------------------------------------------------------------------------
// 上传 CTA：未登录先登录，成功后进上传页
// ---------------------------------------------------------------------------

const uploadLoginOpen = ref(false)

function goUpload() {
  if (!auth.isLoggedIn) {
    uploadLoginOpen.value = true
    return
  }
  router.push({ name: 'case-upload', query: { returnTo: route.fullPath } })
}

function onUploadLoginSuccess() {
  router.push({ name: 'case-upload' })
}

// ---------------------------------------------------------------------------
// 状态视图辅助
// ---------------------------------------------------------------------------

const hasConditions = computed(() =>
  Boolean(query.value.category || query.value.q || query.value.region_code),
)

function clearConditions() {
  router.push({ name: 'cases', query: {} })
}

function goPage(p: number) {
  patchQuery({ page: p })
}

const SKELETON_COUNT = 6
</script>

<template>
  <section class="cases-page page-container">
    <!-- 头部（设计稿：CASE LIBRARY / 治理案例，开放复用） -->
    <header class="cases-hero">
      <p class="cases-hero__eyebrow">CASE LIBRARY</p>
      <h1 class="cases-hero__title">治理案例，开放复用</h1>
      <p class="cases-hero__desc">
        经审核的优质案例向全网开放，注册用户可上传自己的实践并纳入个人案例库。
      </p>
    </header>

    <p v-if="isDemoData" class="cases-demo" role="note">
      当前展示的是虚构脱敏案例，仅用于验证搜索、筛选、登录和上传流程，不代表真实治理成果。
    </p>

    <!-- 搜索（page-map 要求；设计稿未画出，已登记 plan Q2） -->
    <div class="cases-toolbar__search">
      <CaseSearchBar v-model="keyword" />
    </div>

    <!-- 分类胶囊 + 排序 + 视图切换 -->
    <div class="cases-toolbar">
      <CaseCategoryPills
        v-model="category"
        :categories="CASE_CATEGORIES"
        :counts="categoryCounts"
      />
      <div class="cases-toolbar__side">
        <label class="cases-sort">
          <span class="cases-sort__label">排序</span>
          <select v-model="sort" class="cases-sort__select" aria-label="排序方式">
            <option value="latest">最新更新</option>
            <option value="popular">最多浏览</option>
          </select>
        </label>
        <button
          type="button"
          class="cases-view-toggle"
          :aria-label="view === 'card' ? '切换到列表视图' : '切换到卡片视图'"
          :title="view === 'card' ? '列表视图' : '卡片视图'"
          @click="view = view === 'card' ? 'list' : 'card'"
        >
          <LayoutGrid v-if="view === 'list'" :size="18" aria-hidden="true" />
          <ListIcon v-else :size="18" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- 结果计数 -->
    <p v-if="!loading && list" class="cases-count" aria-live="polite">共 {{ list.total }} 个案例</p>

    <!-- 加载中：骨架 -->
    <div v-if="loading" class="cases-grid" aria-busy="true" aria-label="加载中">
      <div v-for="i in SKELETON_COUNT" :key="i" class="case-skeleton">
        <div class="case-skeleton__line case-skeleton__line--short" />
        <div class="case-skeleton__line case-skeleton__line--title" />
        <div class="case-skeleton__line" />
        <div class="case-skeleton__line case-skeleton__line--short" />
      </div>
    </div>

    <!-- 加载失败 -->
    <div v-else-if="error" class="cases-state" role="alert">
      <p class="cases-state__title">加载失败</p>
      <p class="cases-state__desc">{{ error }}</p>
      <button type="button" class="cases-state__action" @click="store.fetchList(query)">
        重试
      </button>
    </div>

    <!-- 空结果 -->
    <div v-else-if="list && list.total === 0" class="cases-state">
      <p class="cases-state__title">没有找到符合条件的案例</p>
      <p class="cases-state__desc">试试更换关键词，或清空筛选条件后重新浏览。</p>
      <button
        v-if="hasConditions"
        type="button"
        class="cases-state__action"
        @click="clearConditions"
      >
        清空筛选条件
      </button>
    </div>

    <!-- 卡片视图 -->
    <div v-else-if="list && view === 'card'" class="cases-grid">
      <CaseCard v-for="item in list.data" :key="item.id" :item="item" @open="openCase" />
    </div>

    <!-- 列表视图 -->
    <CaseTable v-else-if="list" :items="list.data" @open="openCase" />

    <!-- 分页 -->
    <CasePagination
      v-if="list && !loading && !error"
      :page="list.page"
      :page-size="list.pageSize"
      :total="list.total"
      @change="goPage"
    />

    <!-- 上传 CTA（设计稿底部红色按钮） -->
    <div class="cases-cta">
      <button type="button" class="cases-cta__button" @click="goUpload">上传我的案例</button>
      <RouterLink v-if="auth.isLoggedIn" class="cases-cta__my" to="/my/cases">我的案例</RouterLink>
    </div>

    <!-- 登录拦截弹窗 -->
    <AuthPromptModal :open="loginOpen" @close="loginOpen = false" @success="onLoginSuccess" />
    <AuthPromptModal
      :open="uploadLoginOpen"
      message="登录后上传案例"
      @close="uploadLoginOpen = false"
      @success="onUploadLoginSuccess"
    />
  </section>
</template>

<style scoped>
.cases-page {
  padding-block: 72px 96px;
}

.cases-hero {
  text-align: center;
}

.cases-hero__eyebrow {
  margin: 0 0 14px;
  color: var(--color-brand);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.22em;
}

.cases-hero__title {
  margin: 0;
  font-family: var(--serif);
  font-size: 46px;
  font-weight: 900;
  line-height: 1.2;
}

.cases-hero__desc {
  max-width: 640px;
  margin: 20px auto 0;
  color: var(--color-muted);
  font-size: 16px;
  line-height: 1.8;
}

.cases-demo {
  max-width: 760px;
  margin: 24px auto 0;
  padding: 11px 16px;
  border: 1px solid #ead9dc;
  border-radius: 9px;
  color: #8b5158;
  background: #fff8f9;
  font-size: 13px;
  line-height: 1.7;
  text-align: center;
}

.cases-toolbar__search {
  display: flex;
  justify-content: center;
  margin-top: 40px;
}

.cases-toolbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-top: 28px;
}

.cases-toolbar__side {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
}

.cases-sort {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.cases-sort__label {
  color: var(--color-muted);
  font-size: 13px;
}

.cases-sort__select {
  padding: 8px 12px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-ink);
  font-size: 14px;
  background: var(--color-surface);
  cursor: pointer;
}

.cases-view-toggle {
  display: inline-grid;
  width: 42px;
  height: 42px;
  flex: none;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: 50%;
  color: var(--color-ink);
  background: var(--color-surface);
  cursor: pointer;
}

.cases-view-toggle:hover {
  border-color: var(--color-ink);
}

.cases-count {
  margin: 22px 0 4px;
  color: var(--color-muted);
  font-size: 13px;
}

.cases-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 24px;
  margin-top: 20px;
}

.cases-state {
  padding: 88px 24px;
  text-align: center;
}

.cases-state__title {
  margin: 0 0 10px;
  font-size: 20px;
  font-weight: 700;
}

.cases-state__desc {
  margin: 0 0 24px;
  color: var(--color-muted);
  font-size: 14px;
}

.cases-state__action {
  padding: 11px 32px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  font-size: 14px;
  background: var(--color-brand);
  cursor: pointer;
}

.cases-state__action:hover {
  background: var(--color-brand-dark);
}

.case-skeleton {
  padding: 26px 28px;
  border: 1px solid var(--color-border);
  border-radius: 16px;
}

.case-skeleton__line {
  height: 14px;
  margin-bottom: 14px;
  border-radius: 7px;
  background: linear-gradient(90deg, #f0eeee 25%, #e6e3e4 50%, #f0eeee 75%);
  background-size: 200% 100%;
  animation: shimmer 1.2s infinite;
}

.case-skeleton__line--short {
  width: 40%;
}

.case-skeleton__line--title {
  width: 80%;
  height: 20px;
}

@keyframes shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.cases-cta {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding-top: 12px;
}

.cases-cta__button {
  padding: 16px 64px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  font-size: 17px;
  font-weight: 600;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 8px 11px rgba(164, 0, 17, 0.28);
  cursor: pointer;
  transition:
    background 140ms ease,
    transform 140ms ease;
}

.cases-cta__button:hover {
  background: var(--color-brand-dark);
  transform: translateY(-1px);
}

.cases-cta__my {
  color: var(--color-muted);
  font-size: 14px;
  text-decoration: none;
}

.cases-cta__my:hover {
  color: var(--color-brand);
}

@media (max-width: 960px) {
  .cases-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (max-width: 768px) {
  .cases-page {
    padding-block: 48px 72px;
  }

  .cases-hero__title {
    font-size: 34px;
  }

  .cases-toolbar {
    flex-direction: column;
  }

  .cases-toolbar__side {
    align-self: flex-end;
  }
}

@media (max-width: 480px) {
  .cases-grid {
    grid-template-columns: 1fr;
    gap: 16px;
  }

  .cases-hero__title {
    font-size: 28px;
  }

  .cases-cta__button {
    width: 100%;
    padding: 15px;
  }
}
</style>
