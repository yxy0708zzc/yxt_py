<script setup lang="ts">
// 插件市场：左侧分区框 + 右侧卡片网格 / 详情。
// 插件是声明式的（只有提示词片段、模式名、入口链接），用户可以一键关闭，关掉后 AI 不再使用它。
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  Boxes,
  Check,
  Package,
  Plug,
  Power,
  Puzzle,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-vue-next'
import { pluginsApi, type PluginCardItem, type PluginDetail } from '../../shared/api/plugins'

type Scope = 'all' | 'installed' | 'enabled'

const route = useRoute()
const router = useRouter()

const items = ref<PluginCardItem[]>([])
const categories = ref<{ name: string; count: number }[]>([])
const loading = ref(false)
const listError = ref('')
const busySlug = ref('')

const detail = ref<PluginDetail | null>(null)
const detailLoading = ref(false)
const detailError = ref('')

const keyword = ref(String(route.query.q || ''))
const scope = computed<Scope>(() => {
  const value = String(route.query.scope || '')
  return value === 'installed' || value === 'enabled' ? value : 'all'
})
const category = computed(() => String(route.query.cat || ''))
const activeSlug = computed(() => String(route.query.id || ''))
const installedCount = computed(() => items.value.filter((item) => item.installed).length)
const enabledCount = computed(() => items.value.filter((item) => item.installed && item.enabled).length)

const visible = computed(() => {
  const query = keyword.value.trim()
  return items.value.filter((item) => {
    if (scope.value === 'installed' && !item.installed) return false
    if (scope.value === 'enabled' && !(item.installed && item.enabled)) return false
    if (category.value && item.category !== category.value) return false
    if (!query) return true
    return [item.name, item.summary, item.category, ...item.modes].join(' ').includes(query)
  })
})

/** 所有浏览状态都写进 URL，刷新与分享都能还原。 */
function setQuery(patch: Record<string, string>) {
  const next: Record<string, string> = {
    scope: scope.value,
    cat: category.value,
    q: keyword.value.trim(),
    id: activeSlug.value,
    ...patch,
  }
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(next)) if (value) query[key] = value
  void router.replace({ path: route.path, query })
}

function pickCategory(name: string) {
  setQuery({ cat: category.value === name ? '' : name })
}

function pickScope(value: Scope) {
  setQuery({ scope: value === 'all' ? '' : value })
}

function openDetail(slug: string) {
  setQuery({ id: slug })
}

function closeDetail() {
  setQuery({ id: '' })
}

async function loadList() {
  loading.value = true
  listError.value = ''
  try {
    const data = await pluginsApi.list()
    items.value = data.plugins
    categories.value = data.categories
  } catch (error) {
    listError.value = error instanceof Error ? error.message : '插件列表加载失败'
  } finally {
    loading.value = false
  }
}

async function loadDetail() {
  const slug = activeSlug.value
  detail.value = null
  detailError.value = ''
  if (!slug) return
  detailLoading.value = true
  try {
    const data = await pluginsApi.detail(slug)
    if (activeSlug.value === slug) detail.value = data.plugin
  } catch (error) {
    if (activeSlug.value === slug)
      detailError.value = error instanceof Error ? error.message : '插件详情加载失败'
  } finally {
    detailLoading.value = false
  }
}

async function run(slug: string, task: () => Promise<void>) {
  if (busySlug.value) return
  busySlug.value = slug
  try {
    await task()
    await loadList()
    if (activeSlug.value === slug) await loadDetail()
  } catch (error) {
    listError.value = error instanceof Error ? error.message : '操作失败'
  } finally {
    busySlug.value = ''
  }
}

function install(slug: string) {
  void run(slug, async () => {
    await pluginsApi.install(slug)
  })
}

function toggle(slug: string, enabled: boolean) {
  void run(slug, async () => {
    await pluginsApi.toggle(slug, enabled)
  })
}

function uninstall(slug: string) {
  void run(slug, async () => {
    await pluginsApi.uninstall(slug)
  })
}

function capabilityCount(item: PluginCardItem | PluginDetail) {
  if ('fragmentCount' in item) return item.fragmentCount
  return item.capabilities?.prompt_fragments?.length || 0
}

function when(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

watch(
  () => route.query.id,
  () => void loadDetail(),
  { immediate: true },
)
watch(
  () => route.query.q,
  (value) => {
    keyword.value = String(value || '')
  },
)

void loadList()
</script>

<template>
  <section class="plugins">
    <header class="plugins__head">
      <div>
        <h1>插件市场</h1>
        <p>官方插件，一键装上给小智加新能力；随时可以关掉，关掉后 AI 就不再使用它</p>
      </div>
      <div class="plugins__stats">
        <span><strong>{{ items.length }}</strong> 个插件</span>
        <span><strong>{{ installedCount }}</strong> 已安装</span>
        <span><strong>{{ enabledCount }}</strong> 使用中</span>
      </div>
    </header>

    <div class="plugins__body">
      <aside class="panel side">
        <div class="side__group">
          <p class="side__label">我的插件</p>
          <button
            type="button"
            class="side__item"
            :class="{ 'is-active': scope === 'all' && !category }"
            @click="pickScope('all')"
          >
            <Boxes :size="15" />
            <span>全部插件</span>
            <em>{{ items.length }}</em>
          </button>
          <button
            type="button"
            class="side__item"
            :class="{ 'is-active': scope === 'installed' }"
            @click="pickScope('installed')"
          >
            <Package :size="15" />
            <span>已安装</span>
            <em>{{ installedCount }}</em>
          </button>
          <button
            type="button"
            class="side__item"
            :class="{ 'is-active': scope === 'enabled' }"
            @click="pickScope('enabled')"
          >
            <Power :size="15" />
            <span>使用中</span>
            <em>{{ enabledCount }}</em>
          </button>
        </div>

        <div class="side__group">
          <div class="side__head">
            <button
              v-if="category"
              type="button"
              class="side__clear"
              title="清除分类筛选"
              @click="setQuery({ cat: '' })"
            >
              <X :size="11" /> 清除
            </button>
            <p class="side__label">分类</p>
          </div>
          <button
            v-for="item in categories"
            :key="item.name"
            type="button"
            class="side__item"
            :class="{ 'is-active': category === item.name }"
            @click="pickCategory(item.name)"
          >
            <Sparkles :size="15" />
            <span>{{ item.name }}</span>
            <em>{{ item.count }}</em>
          </button>
          <p v-if="!categories.length" class="side__empty">还没有分类</p>
        </div>

        <p class="side__hint">
          <Plug :size="13" />
          插件由平台提供，只包含提示词与入口，不会执行代码、也不会外发数据。
        </p>
      </aside>

      <div class="panel main" :class="{ 'main--detail': activeSlug }">
        <!-- 详情 -->
        <template v-if="activeSlug">
          <header class="detail__bar">
            <button type="button" class="ghost-btn" @click="closeDetail">
              <ArrowLeft :size="15" /> 返回市场
            </button>
            <p v-if="listError" class="state is-error" role="alert">{{ listError }}</p>
          </header>

          <p v-if="detailError" class="state is-error" role="alert">{{ detailError }}</p>
          <p v-else-if="detailLoading" class="state">加载中…</p>

          <article v-else-if="detail" class="detail">
            <header class="detail__head">
              <span class="detail__icon">{{ detail.icon }}</span>
              <div class="detail__title">
                <h2>{{ detail.name }}</h2>
                <p>
                  <span class="chip">{{ detail.category }}</span>
                  <span>v{{ detail.version }}</span>
                  <span>{{ detail.installs }} 人在用</span>
                  <span>更新于 {{ when(detail.updatedAt) }}</span>
                </p>
              </div>
              <div class="detail__actions">
                <button
                  v-if="!detail.installed"
                  type="button"
                  class="solid-btn"
                  :disabled="busySlug === detail.slug"
                  @click="install(detail.slug)"
                >
                  <Check :size="14" /> 安装
                </button>
                <template v-else>
                  <button
                    type="button"
                    class="solid-btn"
                    :class="{ 'is-muted': detail.enabled }"
                    :disabled="busySlug === detail.slug"
                    @click="toggle(detail.slug, !detail.enabled)"
                  >
                    <Power :size="14" /> {{ detail.enabled ? '关闭使用' : '开启使用' }}
                  </button>
                  <button
                    type="button"
                    class="ghost-btn is-danger"
                    :disabled="busySlug === detail.slug"
                    @click="uninstall(detail.slug)"
                  >
                    <Trash2 :size="14" /> 卸载
                  </button>
                </template>
              </div>
            </header>

            <p class="detail__summary">{{ detail.summary }}</p>
            <p v-if="detail.description" class="detail__desc">{{ detail.description }}</p>

            <section class="detail__block">
              <h3>它会带来什么</h3>
              <ul class="detail__caps">
                <li>
                  <strong>{{ detail.capabilities.prompt_fragments?.length || 0 }}</strong>
                  段提示词（会拼进 AI 的系统提示，关闭后立即失效）
                </li>
                <li v-if="detail.capabilities.modes?.length">
                  <strong>{{ detail.capabilities.modes.join('、') }}</strong>
                  等模式
                </li>
                <li v-if="detail.capabilities.links?.length">
                  <strong>{{ detail.capabilities.links.length }}</strong> 个入口链接
                </li>
              </ul>
              <div v-if="detail.capabilities.prompt_fragments?.length" class="detail__fragments">
                <p v-for="(text, index) in detail.capabilities.prompt_fragments" :key="index">
                  {{ text }}
                </p>
              </div>
            </section>

            <section v-if="detail.versions.length" class="detail__block">
              <h3>版本记录</h3>
              <ul class="detail__versions">
                <li v-for="item in detail.versions" :key="item.version">
                  <strong>v{{ item.version }}</strong>
                  <span>{{ when(item.publishedAt) }}</span>
                  <p>{{ item.changelog || '常规更新' }}</p>
                </li>
              </ul>
            </section>
          </article>
        </template>

        <!-- 卡片列表 -->
        <template v-else>
          <div class="main__bar">
            <label class="search">
              <Search :size="15" aria-hidden="true" />
              <input
                v-model="keyword"
                type="search"
                placeholder="搜索插件名称、能力…"
                aria-label="搜索插件"
                @change="setQuery({ q: keyword.trim() })"
              />
            </label>
          </div>

          <p v-if="listError" class="state is-error" role="alert">{{ listError }}</p>
          <p v-else-if="loading" class="state">加载中…</p>

          <div v-else-if="visible.length" class="cards">
            <article
              v-for="item in visible"
              :key="item.slug"
              class="card"
              :class="{ 'is-installed': item.installed }"
              tabindex="0"
              @click="openDetail(item.slug)"
              @keyup.enter="openDetail(item.slug)"
            >
              <header class="card__head">
                <span class="card__icon">{{ item.icon }}</span>
                <div class="card__title">
                  <strong>{{ item.name }}</strong>
                  <small>v{{ item.version }} · {{ item.installs }} 人在用</small>
                </div>
                <span v-if="item.installed && item.enabled" class="card__badge">使用中</span>
                <span v-else-if="item.installed" class="card__badge is-off">已关闭</span>
              </header>
              <p class="card__summary">{{ item.summary }}</p>
              <footer class="card__foot">
                <span class="chip">{{ item.category }}</span>
                <span class="card__meta">{{ capabilityCount(item) }} 段提示词</span>
                <button
                  v-if="!item.installed"
                  type="button"
                  class="card__action"
                  :disabled="busySlug === item.slug"
                  @click.stop="install(item.slug)"
                >
                  安装
                </button>
                <button
                  v-else
                  type="button"
                  class="card__action is-ghost"
                  :disabled="busySlug === item.slug"
                  @click.stop="toggle(item.slug, !item.enabled)"
                >
                  {{ item.enabled ? '关闭' : '开启' }}
                </button>
              </footer>
            </article>
          </div>

          <div v-else class="empty">
            <Puzzle :size="26" />
            <strong>
              {{ keyword || category || scope !== 'all' ? '没有匹配的插件' : '市场里还没有插件' }}
            </strong>
            <span v-if="!keyword && !category && scope === 'all'">
              插件由平台管理员上传，上架后会出现在这里。
            </span>
          </div>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.plugins {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 18px 22px 24px;
  box-sizing: border-box;
  overflow: hidden;
  background: #fbfafb;
}
.plugins__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.plugins__head h1 {
  margin: 0;
  color: var(--chat-ink, #322a28);
  font-size: 20px;
}
.plugins__head p {
  margin: 4px 0 0;
  color: var(--chat-muted, #8a7d82);
  font-size: 12.5px;
}
.plugins__stats {
  display: flex;
  gap: 14px;
  color: var(--chat-muted, #8a7d82);
  font-size: 12px;
}
.plugins__stats strong {
  color: var(--color-brand, #920303);
  font-size: 14px;
}
.plugins__body {
  display: grid;
  grid-template-columns: 226px minmax(0, 1fr);
  gap: 14px;
  min-height: 0;
  flex: 1;
}
.panel {
  min-height: 0;
  padding: 12px 12px 14px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 14px;
  background: #fff;
  overflow-y: auto;
}
.side {
  display: flex;
  align-self: start;
  flex-direction: column;
  gap: 14px;
}
.side__group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.side__label {
  margin: 4px 8px 6px;
  color: #a49a9e;
  font-size: 11px;
  letter-spacing: 1px;
}
.side__head {
  display: flex;
  height: 18px;
  align-items: center;
  gap: 8px;
  margin: 4px 8px 6px;
}
.side__head .side__label {
  flex: none;
  margin: 0;
}
.side__clear {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-brand, #920303);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.side__clear:hover {
  text-decoration: underline;
}
.side__item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: #5d565a;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.side__item span {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.side__item em {
  color: #a49a9e;
  font-size: 11px;
  font-style: normal;
}
.side__item:hover {
  background: #fdf5f6;
  color: var(--color-brand, #920303);
}
.side__item.is-active {
  background: #fdeef0;
  color: var(--color-brand, #920303);
  font-weight: 500;
}
.side__item.is-active em {
  color: var(--color-brand, #920303);
}
.side__empty {
  margin: 2px 10px;
  color: #b3aaaf;
  font-size: 12px;
}
.side__hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 2px 0 0;
  padding: 10px;
  border-radius: 10px;
  background: #faf6f7;
  color: #9a9298;
  font-size: 11.5px;
  line-height: 1.6;
}
.main {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.main.panel {
  padding: 0;
  border: 0;
  background: transparent;
  border-radius: 0;
}
.main__bar {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  flex-wrap: wrap;
}
.search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 260px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 999px;
  background: #fff;
  color: var(--chat-muted, #8a7d82);
}
.search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--chat-ink, #322a28);
  font-size: 13px;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(258px, 1fr));
  gap: 12px;
  align-content: start;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 14px;
  background: #fff;
  cursor: pointer;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
}
.card:hover {
  border-color: #ecc8ce;
  box-shadow: 0 6px 18px rgba(146, 3, 3, 0.07);
  transform: translateY(-1px);
}
.card.is-installed {
  border-color: #f0d3d7;
  background: linear-gradient(180deg, #fffafb, #fff);
}
.card__head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.card__icon {
  display: grid;
  flex: none;
  width: 38px;
  height: 38px;
  place-items: center;
  border-radius: 11px;
  background: #fdf0f2;
  font-size: 19px;
}
.card__title {
  min-width: 0;
  flex: 1;
}
.card__title strong {
  display: block;
  overflow: hidden;
  color: #2a2326;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card__title small {
  color: #a49a9e;
  font-size: 11px;
}
.card__badge {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: #fdeef0;
  color: var(--color-brand, #920303);
  font-size: 10.5px;
}
.card__badge.is-off {
  background: #f1ecee;
  color: #8a8589;
}
.card__summary {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: #6b626a;
  font-size: 12.5px;
  line-height: 1.6;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.card__foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: auto;
}
.chip {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f6f2f3;
  color: #6b626a;
  font-size: 10.5px;
}
.card__meta {
  flex: 1;
  color: #b3aaaf;
  font-size: 11px;
}
.card__action {
  height: 26px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--color-brand, #920303);
  color: #fff;
  font-size: 11.5px;
  cursor: pointer;
}
.card__action:disabled {
  opacity: 0.6;
  cursor: default;
}
.card__action.is-ghost {
  border-color: var(--chat-border, #efe7e4);
  background: #fff;
  color: #6b626a;
}
.card__action.is-ghost:hover {
  border-color: #ecc8ce;
  color: var(--color-brand, #920303);
}
.main--detail {
  gap: 10px;
}
.detail__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.ghost-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px 0 9px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 999px;
  background: #fff;
  color: #4a4448;
  font-size: 12.5px;
  cursor: pointer;
}
.ghost-btn:hover {
  border-color: #ecc8ce;
  color: var(--color-brand, #920303);
}
.ghost-btn.is-danger:hover {
  border-color: #f0c2c8;
  background: #fdeef0;
  color: #b5121f;
}
.solid-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: var(--color-brand, #920303);
  color: #fff;
  font-size: 12.5px;
  cursor: pointer;
}
.solid-btn.is-muted {
  background: #f1ecee;
  color: #5d565a;
}
.solid-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 860px;
  padding: 18px 20px 20px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 14px;
  background: #fff;
}
.detail__head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}
.detail__icon {
  display: grid;
  flex: none;
  width: 46px;
  height: 46px;
  place-items: center;
  border-radius: 13px;
  background: #fdf0f2;
  font-size: 23px;
}
.detail__title {
  min-width: 0;
  flex: 1;
}
.detail__title h2 {
  margin: 0;
  color: #2a2326;
  font-size: 18px;
}
.detail__title p {
  display: flex;
  gap: 8px;
  margin: 6px 0 0;
  flex-wrap: wrap;
  color: #a49a9e;
  font-size: 11.5px;
}
.detail__actions {
  display: flex;
  gap: 8px;
}
.detail__summary {
  margin: 0;
  padding: 12px 14px;
  border-radius: 12px;
  background: #faf6f7;
  color: #4a4448;
  font-size: 13.5px;
  line-height: 1.7;
}
.detail__desc {
  margin: 0;
  color: #4a4448;
  font-size: 13px;
  line-height: 1.8;
  white-space: pre-wrap;
}
.detail__block h3 {
  margin: 0 0 8px;
  color: #2a2326;
  font-size: 13.5px;
}
.detail__caps {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  color: #6b626a;
  font-size: 12.5px;
}
.detail__caps strong {
  margin-right: 6px;
  color: var(--color-brand, #920303);
}
.detail__fragments {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}
.detail__fragments p {
  margin: 0;
  padding: 10px 12px;
  border-left: 3px solid #f0d3d7;
  border-radius: 0 10px 10px 0;
  background: #fdfbfb;
  color: #5d565a;
  font-size: 12.5px;
  line-height: 1.7;
}
.detail__versions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.detail__versions li {
  padding: 10px 12px;
  border: 1px solid var(--chat-border, #efe7e4);
  border-radius: 10px;
  font-size: 12px;
  color: #6b626a;
}
.detail__versions strong {
  margin-right: 8px;
  color: #2a2326;
}
.detail__versions p {
  margin: 4px 0 0;
  color: #8a7d82;
}
.state {
  margin: 0;
  padding: 16px 2px;
  color: var(--chat-muted, #8a7d82);
  font-size: 13px;
}
.state.is-error {
  color: #b5333f;
}
.empty {
  display: flex;
  min-height: 260px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: #b3aaaf;
}
.empty strong {
  color: #6b626a;
  font-size: 14px;
  font-weight: 500;
}
.empty span {
  font-size: 12px;
}
@media (max-width: 1180px) {
  /* 窄屏仍保持左右两栏，只把左栏收窄，避免分区框跑到上方把内容挤下去 */
  .plugins__body {
    grid-template-columns: 190px minmax(0, 1fr);
  }
  .side__hint {
    display: none;
  }
}
@media (max-width: 880px) {
  .plugins__body {
    grid-template-columns: minmax(0, 1fr);
  }
  .side {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .side__group {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
  }
  .side__head,
  .side__label,
  .side__hint {
    display: none;
  }
}
</style>
