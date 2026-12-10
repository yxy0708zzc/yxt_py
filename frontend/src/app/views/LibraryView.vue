<script setup lang="ts">
// 资料库：案例 / 法规 / 指导文档三个分区的原文浏览。
// 状态全部放在 URL（?tab=&q=&id=），聊天里的引用链接直接落到同一处。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BookOpen, FileText, Scale, Search } from 'lucide-vue-next'
import {
  libraryApi,
  type LibraryCaseDetail,
  type LibraryCaseItem,
  type LibraryCounts,
  type LibraryGuideDetail,
  type LibraryGuideItem,
  type LibraryLawDetail,
  type LibraryLawItem,
} from '../../shared/api/library'
import { renderChatMarkdown } from '../../shared/utils/chatMarkdown'

type TabKey = 'cases' | 'laws' | 'guides'

const TABS: { key: TabKey; label: string; icon: typeof FileText }[] = [
  { key: 'cases', label: '案例', icon: FileText },
  { key: 'laws', label: '法规', icon: Scale },
  { key: 'guides', label: '指导文档', icon: BookOpen },
]

const route = useRoute()
const router = useRouter()

const tab = ref<TabKey>('cases')
const keyword = ref('')
const searchInput = ref('')
const currentId = ref('')

const counts = ref<LibraryCounts | null>(null)
const cases = ref<LibraryCaseItem[]>([])
const laws = ref<LibraryLawItem[]>([])
const guides = ref<LibraryGuideItem[]>([])

const caseDetail = ref<LibraryCaseDetail | null>(null)
const lawDetail = ref<LibraryLawDetail | null>(null)
const guideDetail = ref<LibraryGuideDetail | null>(null)

const loadingList = ref(false)
const loadingDetail = ref(false)
const listError = ref('')
const detailError = ref('')

let searchTimer: number | undefined
let listSeq = 0
let detailSeq = 0

const currentTabLabel = computed(
  () => TABS.find((item) => item.key === tab.value)?.label || '',
)

function tabFromQuery(value: unknown): TabKey {
  return value === 'laws' || value === 'guides' ? value : 'cases'
}

function detailMarkdown(source: string) {
  return renderChatMarkdown(source || '')
}

/** 指南正文常以「# 标题」开头，而标题已经渲染在页头，重复的话去掉第一行。 */
function guideBody(guide: LibraryGuideDetail) {
  const content = guide.content.replace(/^#\s+(.+)\n+/, (match, title: string) =>
    title.trim() === guide.name.trim() ? '' : match,
  )
  return renderChatMarkdown(content)
}

function regionOf(item: LibraryCaseItem) {
  return item.region || '未标注地区'
}

async function loadCounts() {
  try {
    counts.value = await libraryApi.counts()
  } catch {
    /* 计数失败不影响正文浏览 */
  }
}

async function loadList() {
  const seq = ++listSeq
  loadingList.value = true
  listError.value = ''
  try {
    if (tab.value === 'cases') {
      const result = await libraryApi.cases({ q: keyword.value, category: '' })
      if (seq === listSeq) cases.value = result.cases
    } else if (tab.value === 'laws') {
      const result = await libraryApi.laws({ q: keyword.value })
      if (seq === listSeq) laws.value = result.laws
    } else {
      const result = await libraryApi.guides({ q: keyword.value })
      if (seq === listSeq) guides.value = result.guides
    }
  } catch (error) {
    if (seq === listSeq) listError.value = error instanceof Error ? error.message : '加载失败'
  } finally {
    if (seq === listSeq) loadingList.value = false
  }
}

async function loadDetail() {
  const id = currentId.value
  const seq = ++detailSeq
  caseDetail.value = null
  lawDetail.value = null
  guideDetail.value = null
  detailError.value = ''
  if (!id) {
    loadingDetail.value = false
    return
  }
  loadingDetail.value = true
  try {
    if (tab.value === 'cases') {
      const result = await libraryApi.caseDetail(id)
      if (seq === detailSeq) caseDetail.value = result.case
    } else if (tab.value === 'laws') {
      const result = await libraryApi.lawDetail(id)
      if (seq === detailSeq) lawDetail.value = result.law
    } else {
      const result = await libraryApi.guideDetail(id)
      if (seq === detailSeq) guideDetail.value = result.guide
    }
  } catch (error) {
    if (seq === detailSeq) detailError.value = error instanceof Error ? error.message : '原文加载失败'
  } finally {
    if (seq === detailSeq) loadingDetail.value = false
  }
}

function syncQuery(patch: Record<string, string | undefined>) {
  const next: Record<string, string> = {}
  const merged = { tab: tab.value, q: keyword.value, id: currentId.value, ...patch }
  if (merged.tab && merged.tab !== 'cases') next.tab = merged.tab
  if (merged.q) next.q = merged.q
  if (merged.id) next.id = merged.id
  void router.replace({ path: route.path, query: next })
}

function applyQuery() {
  const nextTab = tabFromQuery(route.query.tab)
  const nextKeyword = String(route.query.q || '')
  const nextId = String(route.query.id || '')
  const listChanged = nextTab !== tab.value || nextKeyword !== keyword.value
  const detailChanged = nextId !== currentId.value || nextTab !== tab.value
  tab.value = nextTab
  keyword.value = nextKeyword
  searchInput.value = nextKeyword
  currentId.value = nextId
  if (listChanged) void loadList()
  if (detailChanged) void loadDetail()
}

function switchTab(key: TabKey) {
  if (key === tab.value) return
  syncQuery({ tab: key, id: undefined })
}

function onSearchInput() {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    syncQuery({ q: searchInput.value.trim(), id: undefined })
  }, 300)
}

function selectItem(id: string) {
  if (id === currentId.value) return
  syncQuery({ id })
}

onMounted(() => {
  void loadCounts()
})

onBeforeUnmount(() => {
  window.clearTimeout(searchTimer)
})

watch(
  () => route.query,
  () => {
    if (route.name === 'workspace-library') applyQuery()
  },
  { immediate: true, deep: true },
)
</script>

<template>
  <section class="library">
    <header class="library__head">
      <div>
        <h1>资料库</h1>
        <p>案例、法规与指导文档的原文；AI 回答里的引用会直接跳到这里</p>
      </div>
    </header>

    <div class="library__bar">
      <nav class="library__tabs" role="tablist" aria-label="资料分区">
        <button
          v-for="item in TABS"
          :key="item.key"
          type="button"
          role="tab"
          :aria-selected="tab === item.key"
          :class="{ 'is-active': tab === item.key }"
          @click="switchTab(item.key)"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
          <em v-if="counts">{{ counts[item.key] }}</em>
        </button>
      </nav>
      <label class="library__search">
        <Search :size="15" aria-hidden="true" />
        <input
          v-model="searchInput"
          type="search"
          :placeholder="`在${currentTabLabel}中搜索…`"
          aria-label="搜索资料"
          @input="onSearchInput"
        />
      </label>
    </div>

    <div class="library__body">
      <article class="panel list">
        <p v-if="listError" class="state is-error" role="alert">{{ listError }}</p>
        <p v-else-if="loadingList" class="state">加载中…</p>

        <ul v-else-if="tab === 'cases' && cases.length" class="items">
          <li
            v-for="item in cases"
            :key="item.id"
            :class="{ 'is-active': currentId === item.id }"
            tabindex="0"
            @click="selectItem(item.id)"
            @keyup.enter="selectItem(item.id)"
          >
            <strong>{{ item.title }}</strong>
            <span class="items__meta">{{ item.category }} · {{ regionOf(item) }}</span>
            <p v-if="item.summary">{{ item.summary }}</p>
          </li>
        </ul>

        <ul v-else-if="tab === 'laws' && laws.length" class="items">
          <li
            v-for="item in laws"
            :key="item.id"
            :class="{ 'is-active': currentId === item.id }"
            tabindex="0"
            @click="selectItem(item.id)"
            @keyup.enter="selectItem(item.id)"
          >
            <strong>{{ item.name }}</strong>
            <span class="items__meta">
              {{ item.category }}<template v-if="item.docNo"> · {{ item.docNo }}</template>
            </span>
            <p v-if="item.excerpt">{{ item.excerpt }}</p>
          </li>
        </ul>

        <ul v-else-if="tab === 'guides' && guides.length" class="items">
          <li
            v-for="item in guides"
            :key="item.id"
            :class="{ 'is-active': currentId === item.id }"
            tabindex="0"
            @click="selectItem(item.id)"
            @keyup.enter="selectItem(item.id)"
          >
            <strong>{{ item.name }}</strong>
            <span class="items__meta">{{ item.category }} · {{ item.length }} 字</span>
            <p v-if="item.when">{{ item.when }}</p>
          </li>
        </ul>

        <div v-else class="empty">
          <component :is="TABS.find((item) => item.key === tab)?.icon || FileText" :size="22" />
          <strong>{{ keyword ? '没有匹配的条目' : `还没有${currentTabLabel}` }}</strong>
        </div>
      </article>

      <aside class="panel detail">
        <p v-if="detailError" class="state is-error" role="alert">{{ detailError }}</p>
        <p v-else-if="loadingDetail" class="state">加载中…</p>

        <template v-else-if="caseDetail">
          <header class="detail__head">
            <h2>{{ caseDetail.title || '未命名案例' }}</h2>
            <p>
              {{ caseDetail.category || '未分类' }}
              <template v-if="caseDetail.province || caseDetail.city">
                · {{ caseDetail.province || '' }}{{ caseDetail.city || '' }}{{ caseDetail.district || '' }}
              </template>
              <template v-if="caseDetail.source"> · 来源：{{ caseDetail.source }}</template>
            </p>
          </header>
          <div class="detail__markdown" v-html="detailMarkdown(String(caseDetail.body || ''))" />
          <p v-if="caseDetail.benefit" class="detail__note">
            <strong>可复用要点：</strong>{{ caseDetail.benefit }}
          </p>
        </template>

        <template v-else-if="lawDetail">
          <header class="detail__head">
            <h2>{{ lawDetail.name }}</h2>
            <p>
              {{ lawDetail.category }}
              <template v-if="lawDetail.docNo"> · {{ lawDetail.docNo }}</template>
              <template v-if="lawDetail.effective"> · 施行 {{ lawDetail.effective }}</template>
              <template v-if="lawDetail.scope"> · 适用范围：{{ lawDetail.scope }}</template>
            </p>
          </header>
          <div class="detail__paragraphs">
            <p v-for="(paragraph, index) in lawDetail.paragraphs" :key="index">{{ paragraph }}</p>
          </div>
        </template>

        <template v-else-if="guideDetail">
          <header class="detail__head">
            <h2>{{ guideDetail.name }}</h2>
            <p>{{ guideDetail.category }} · 全文 {{ guideDetail.length }} 字</p>
          </header>
          <div class="detail__markdown" v-html="guideBody(guideDetail)" />
          <p v-if="guideDetail.truncated" class="detail__note">
            这篇文档较长，此处只显示前 4000 字。
          </p>
        </template>

        <div v-else class="empty">
          <BookOpen :size="22" />
          <strong>还没有选中原文</strong>
          <span>点击左侧任意一条即可在这里查看全文</span>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.library {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 18px 22px 24px;
  box-sizing: border-box;
  overflow: hidden;
}
.library__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.library__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.library__head h1 {
  margin: 0;
  font-size: 20px;
  color: var(--chat-ink, #322a28);
}
.library__head p {
  margin: 4px 0 0;
  color: var(--chat-muted, #8a7d82);
  font-size: 12.5px;
}
.library__search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  min-width: 260px;
  height: 34px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 999px;
  background: #fff;
  color: var(--chat-muted, #8a7d82);
}
.library__search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  font-size: 13px;
  background: transparent;
  color: var(--chat-ink, #322a28);
}
.library__tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: #ece7e9;
}
.library__tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: #5d565a;
  font-size: 13px;
  cursor: pointer;
}
.library__tabs button em {
  min-width: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background: #d9d2d5;
  color: #4a4448;
  font-size: 10.5px;
  font-style: normal;
  line-height: 16px;
  text-align: center;
}
.library__tabs button.is-active {
  background: #fff;
  color: var(--color-brand, #920303);
  box-shadow: 0 1px 3px rgba(44, 37, 48, 0.12);
}
.library__tabs button.is-active em {
  background: var(--color-brand, #920303);
  color: #fff;
}
.library__body {
  display: grid;
  grid-template-columns: 340px minmax(0, 1fr);
  gap: 14px;
  min-height: 0;
  flex: 1;
}
.panel {
  min-height: 0;
  padding: 14px 16px 16px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 14px;
  background: #fff;
  overflow-y: auto;
}
.state {
  margin: 0;
  padding: 18px 2px;
  color: var(--chat-muted, #8a7d82);
  font-size: 13px;
}
.state.is-error {
  color: #b5333f;
}
.items {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.items li {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border-radius: 10px;
  cursor: pointer;
}
.items li:hover {
  background: #fbf8f9;
}
.items li.is-active {
  background: var(--chat-soft-red, #fbeff1);
}
.items strong {
  font-size: 13.5px;
  color: var(--chat-ink, #322a28);
}
.items__meta {
  color: var(--chat-muted, #8a7d82);
  font-size: 11.5px;
}
.items p {
  margin: 2px 0 0;
  color: #6b6266;
  font-size: 12px;
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 64px 16px;
  color: #b3aaaf;
  font-size: 12px;
  text-align: center;
}
.empty strong {
  color: #5d565a;
  font-size: 14px;
}
.detail__head {
  padding-bottom: 10px;
  border-bottom: 1px solid #f4eff1;
  max-width: 900px;
}
.detail__head h2 {
  margin: 0;
  font-size: 16px;
  color: var(--chat-ink, #322a28);
}
.detail__head p {
  margin: 4px 0 0;
  color: var(--chat-muted, #8a7d82);
  font-size: 12px;
}
.detail__markdown {
  margin-top: 12px;
  max-width: 900px;
  font-size: 13.5px;
  line-height: 1.85;
  color: #3d363a;
  overflow-wrap: anywhere;
}
.detail__markdown :deep(h3) {
  margin: 14px 0 6px;
  font-size: 14px;
}
.detail__markdown :deep(p) {
  margin: 0 0 8px;
}
.detail__markdown :deep(table) {
  width: 100%;
  margin: 8px 0 12px;
  border-collapse: collapse;
  font-size: 12.5px;
}
.detail__markdown :deep(th),
.detail__markdown :deep(td) {
  padding: 6px 8px;
  border: 1px solid #efe7e4;
  text-align: left;
  vertical-align: top;
}
.detail__markdown :deep(th) {
  background: #faf7f8;
  font-weight: 600;
}
.detail__markdown :deep(h1) {
  margin: 0 0 8px;
  font-size: 16px;
}
.detail__paragraphs {
  margin-top: 12px;
  max-width: 900px;
  font-size: 13.5px;
  line-height: 1.85;
  color: #3d363a;
}
.detail__paragraphs p {
  margin: 0 0 10px;
  text-indent: 2em;
}
.detail__note {
  margin: 12px 0 0;
  max-width: 900px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #faf7f8;
  color: #6b6266;
  font-size: 12.5px;
  line-height: 1.7;
}
@media (max-width: 1180px) {
  .library__body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) minmax(0, 1.2fr);
  }
}
</style>
