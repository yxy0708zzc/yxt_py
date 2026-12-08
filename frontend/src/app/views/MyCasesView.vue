<script setup lang="ts">
// 「我的案例」工作区模块：自带左侧子栏与分页。
// 只展示上传库（user_cases）里属于当前账号的案例；公开案例浏览仍走 /cases。
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { FolderPlus, Layers, SearchCheck } from 'lucide-vue-next'
import { casesApi } from '../../shared/api/cases'
import type { CaseListItem, MyCaseListResult } from '../../shared/types/cases'
import { formatRegionShort } from '../../shared/utils/region'
import { useAuthStore } from '../../shared/stores/auth'
import CaseStatusBadge from '../../shared/components/cases/CaseStatusBadge.vue'
import CaseUploadView from '../../site/views/CaseUploadView.vue'
import emptyMascot from '../../shared/assets/figma/empty-mascot.png'

const PAGE_SIZE = 10

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected'

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '审核中' },
  { key: 'approved', label: '已通过' },
  { key: 'rejected', label: '未通过' },
]

const status = ref<StatusFilter>('all')
const page = ref(1)
const panel = ref<'list' | 'form'>('list')
const editId = ref<string | null>(null)
const result = ref<MyCaseListResult | null>(null)
const loading = ref(true)
const error = ref('')
let revision = 0

const counts = computed(
  () => result.value?.counts ?? { all: 0, pending: 0, approved: 0, rejected: 0 },
)
const total = computed(() => result.value?.total ?? 0)
const pages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))
const rows = computed<CaseListItem[]>(() => result.value?.data ?? [])
const qualified = computed(() => auth.user?.qualification === 'approved')

function countOf(key: StatusFilter): number {
  return counts.value[key] ?? 0
}

async function load() {
  const current = ++revision
  loading.value = true
  error.value = ''
  try {
    const data = await casesApi.listMyCases(status.value, page.value, PAGE_SIZE)
    if (current !== revision) return
    result.value = data
    // 删除/筛选后页码可能越界，回退到最后一页
    if (data.total > 0 && page.value > Math.ceil(data.total / PAGE_SIZE)) {
      page.value = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
    }
  } catch (e) {
    if (current === revision) error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    if (current === revision) loading.value = false
  }
}

function switchStatus(next: StatusFilter) {
  if (next === status.value) {
    panel.value = 'list'
    return
  }
  status.value = next
  page.value = 1
  panel.value = 'list'
}

function goPage(next: number) {
  page.value = Math.min(pages.value, Math.max(1, next))
}

function openCase(item: CaseListItem) {
  void router.push({
    name: 'case-detail',
    params: { id: item.id },
    query: { returnTo: route.fullPath },
  })
}

function editCase(item: CaseListItem) {
  editId.value = item.id
  panel.value = 'form'
}

function createCase() {
  editId.value = null
  panel.value = 'form'
}

function backToList() {
  panel.value = 'list'
  editId.value = null
}

function onSaved() {
  backToList()
  status.value = 'all'
  page.value = 1
  void load()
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
  return new Date(iso).toLocaleDateString('zh-CN')
}

onMounted(load)
watch([status, page], load)
</script>

<template>
  <div class="mycases">
    <aside class="mycases__side" aria-label="我的案例导航">
      <h1 class="mycases__title">我的案例</h1>
      <nav class="mycases__nav">
        <button
          v-for="tab in STATUS_TABS"
          :key="tab.key"
          type="button"
          class="mycases__nav-item"
          :class="{ 'is-active': panel === 'list' && status === tab.key }"
          @click="switchStatus(tab.key)"
        >
          <span>{{ tab.label }}</span>
          <em>{{ countOf(tab.key) }}</em>
        </button>
      </nav>
      <button type="button" class="mycases__create" :disabled="!qualified" @click="createCase">
        <FolderPlus :size="14" />
        新建案例
      </button>
      <button type="button" class="mycases__browse" @click="router.push('/cases')">
        <Layers :size="14" />
        去案例库浏览
      </button>
      <p v-if="!qualified" class="mycases__gate">
        <SearchCheck :size="13" />
        上传案例需资质核验通过
      </p>
    </aside>

    <section class="mycases__main">
      <CaseUploadView
        v-if="panel === 'form'"
        embedded
        :edit-case-id="editId"
        @close="backToList"
        @saved="onSaved"
      />
      <template v-else>
        <header class="mycases__head">
        <div>
          <h2>{{ STATUS_TABS.find((tab) => tab.key === status)?.label }}案例</h2>
          <p>共 {{ total }} 条 · 这是我的投稿，公开浏览请到案例库</p>
        </div>
      </header>

      <p v-if="!qualified" class="mycases__gate mycases__gate--inline">
        <SearchCheck :size="13" />
        当前账号尚未通过资质核验，可以先浏览和编辑草稿；<RouterLink to="/qualification/apply">去提交核验</RouterLink>
      </p>

      <p v-if="error" class="mycases__error" role="alert">{{ error }}</p>

      <div v-if="loading" class="mycases__state">正在加载案例…</div>

      <ul v-else-if="rows.length" class="mycases__list">
        <li v-for="item in rows" :key="item.id" class="mycases__item">
          <div class="mycases__item-head">
            <button type="button" class="mycases__item-title" @click="openCase(item)">
              {{ item.title }}
            </button>
            <CaseStatusBadge :status="item.status" />
          </div>
          <p class="mycases__meta">
            <span>{{ formatRegionShort(item.province, item.city) }}</span>
            <span>{{ item.category || '未分类' }}</span>
            <span>{{ relativeTime(item.updated_at) }}</span>
          </p>
          <p v-if="item.benefit" class="mycases__benefit">{{ item.benefit }}</p>
          <p v-if="item.status === 'rejected' && item.reject_reason" class="mycases__reject">
            未通过原因：{{ item.reject_reason }}
          </p>
          <div class="mycases__actions">
            <button type="button" @click="openCase(item)">查看</button>
            <button type="button" @click="editCase(item)">编辑</button>
          </div>
        </li>
      </ul>

      <div v-else class="mycases__empty">
        <img :src="emptyMascot" alt="" />
        <p>这里还没有案例</p>
        <button type="button" class="mycases__create" :disabled="!qualified" @click="createCase">
          <FolderPlus :size="14" />
          新建我的第一个案例
        </button>
      </div>

      <nav v-if="!loading && total > PAGE_SIZE" class="mycases__pager" aria-label="案例分页">
        <button type="button" :disabled="page <= 1" @click="goPage(page - 1)">上一页</button>
        <span>第 {{ page }} / {{ pages }} 页</span>
        <button type="button" :disabled="page >= pages" @click="goPage(page + 1)">下一页</button>
      </nav>
      </template>
    </section>
  </div>
</template>

<style scoped>
.mycases {
  display: grid;
  grid-template-columns: 208px minmax(0, 1fr);
  gap: 18px;
  height: 100%;
  padding: 18px 22px 24px;
  box-sizing: border-box;
  overflow: hidden;
}
.mycases__side {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 12px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 14px;
  background: #fff;
  overflow-y: auto;
}
.mycases__title {
  margin: 0 4px 4px;
  font-size: 15px;
  color: var(--chat-ink, #322a28);
}
.mycases__nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mycases__nav-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--chat-muted, #7b6f6b);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.mycases__nav-item em {
  font-style: normal;
  font-size: 12px;
  color: #a2948f;
}
.mycases__nav-item:hover {
  background: #faf5f3;
}
.mycases__nav-item.is-active {
  background: #821d12;
  color: #fff;
}
.mycases__nav-item.is-active em {
  color: rgba(255, 255, 255, 0.75);
}
.mycases__create {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 6px;
  padding: 8px 12px;
  border: 0;
  border-radius: 20px;
  background: #821d12;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.mycases__create:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.mycases__browse {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid #ead9d4;
  border-radius: 20px;
  background: #fff;
  color: #821d12;
  font-size: 13px;
  cursor: pointer;
}
.mycases__gate {
  display: flex;
  gap: 6px;
  margin: 4px;
  padding: 8px;
  border-radius: 8px;
  background: #fdf6f1;
  color: #7a4a2f;
  font-size: 12px;
  line-height: 1.6;
}
.mycases__gate--inline {
  align-items: center;
  margin: 0 0 12px;
}
.mycases__gate a {
  color: #821d12;
}
.mycases__main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow-y: auto;
  padding-right: 2px;
}
.mycases__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.mycases__head h2 {
  margin: 0 0 4px;
  font-size: 17px;
  color: var(--chat-ink, #322a28);
}
.mycases__head p {
  margin: 0;
  color: var(--chat-muted, #7b6f6b);
  font-size: 12px;
}
.mycases__error {
  margin: 0 0 10px;
  color: #991826;
  font-size: 13px;
}
.mycases__state {
  padding: 28px 0;
  color: var(--chat-muted, #7b6f6b);
  font-size: 13px;
}
.mycases__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.mycases__item {
  padding: 14px 16px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 12px;
  background: #fff;
}
.mycases__item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.mycases__item-title {
  padding: 0;
  border: 0;
  background: none;
  color: var(--chat-ink, #322a28);
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.mycases__item-title:hover {
  color: #821d12;
}
.mycases__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 6px 0 0;
  color: var(--chat-muted, #7b6f6b);
  font-size: 12px;
}
.mycases__benefit {
  margin: 8px 0 0;
  color: #5d514d;
  font-size: 13px;
  line-height: 1.7;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.mycases__reject {
  margin: 8px 0 0;
  color: #991826;
  font-size: 12px;
}
.mycases__actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.mycases__actions button {
  padding: 4px 12px;
  border: 1px solid #ead9d4;
  border-radius: 16px;
  background: #fff;
  color: #821d12;
  font-size: 12px;
  cursor: pointer;
}
.mycases__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 36px 0;
  color: var(--chat-muted, #7b6f6b);
}
.mycases__empty img {
  width: 96px;
  opacity: 0.85;
}
.mycases__pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin-top: 16px;
  color: var(--chat-muted, #7b6f6b);
  font-size: 12px;
}
.mycases__pager button {
  padding: 5px 14px;
  border: 1px solid #ead9d4;
  border-radius: 16px;
  background: #fff;
  color: #821d12;
  font-size: 12px;
  cursor: pointer;
}
.mycases__pager button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
@media (max-width: 860px) {
  .mycases {
    grid-template-columns: minmax(0, 1fr);
    overflow-y: auto;
  }
  .mycases__side {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
  }
  .mycases__title {
    width: 100%;
  }
  .mycases__nav {
    flex-direction: row;
    flex-wrap: wrap;
  }
  .mycases__main {
    overflow: visible;
  }
}
</style>
