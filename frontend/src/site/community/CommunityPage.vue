<script setup lang="ts">
import { computed, inject, nextTick, onMounted, ref, watch, defineAsyncComponent, toRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { communityKey, ApiError, type Me, type Region } from './api'
import { useResource } from './useResource'
import { colorScale, regionColor } from './colors'
import StatePanel from '../../shared/components/StatePanel.vue'
import Modal from '../../shared/components/Modal.vue'
import { usePageDraft } from '../../shared/utils/pageDraft'
import { useAuthStore } from '../../shared/stores/auth'
import { qualificationDestination } from '../../shared/utils/navigationFlow'
const GovernanceMap = defineAsyncComponent(() => import('./GovernanceMap.vue'))
const services = inject(communityKey)!
const { api } = services
const route = useRoute(),
  router = useRouter()
const overview = useResource((signal) => api.overview(signal)),
  stories = useResource((signal) => api.stories(signal))
const selected = computed(() => (typeof route.query.region === 'string' ? route.query.region : ''))
const detail = useResource((signal) => api.region(selected.value, signal))
const communityDraft = usePageDraft('community-view', () => ({
  query: '',
  tab: 'map' as 'map' | 'list',
}))
const query = toRef(communityDraft.form, 'query')
const tab = toRef(communityDraft.form, 'tab')
const auth = useAuthStore()
const qualificationLink = computed(() => qualificationDestination(auth.user))
const infoOpen = ref(false),
  lightOpen = ref(false),
  me = ref<Me | null>(null),
  busy = ref(false),
  actionError = ref(''),
  needsLogin = ref(false),
  success = ref('')
const filtered = computed(
  () =>
    overview.data.value?.regions
      .filter((r) =>
        query.value.trim()
          ? r.name.includes(query.value.trim()) || r.code.includes(query.value.trim())
          : r.level === 'province',
      )
      .sort((a, b) => b.litCount - a.litCount || a.code.localeCompare(b.code)) ?? [],
)
const provinces = computed(
  () => overview.data.value?.regions.filter((r) => r.level === 'province') ?? [],
)
const selectedProvince = computed(() => {
  const byCode = new Map(overview.data.value?.regions.map((r) => [r.code, r]))
  let r = byCode.get(selected.value)
  while (r?.parentCode) r = byCode.get(r.parentCode)
  return r?.code ?? ''
})
const highlights = computed(() => stories.data.value?.slice(0, 3) ?? [])
const formatDate = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleDateString('zh-CN') : '等待数据接入'
function choose(code: string) {
  void router.push({ path: '/community', query: code ? { region: code } : {} })
}

// 展开省份后，让新出现的市级列表滚动到可见位置（仅列表内部滚动，不动页面）
function scrollChildrenIntoView(code: string) {
  void nextTick(() => {
    document
      .querySelector(`[data-region-children="${code}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
}

// 省内展开：点省就地列出市级，带放大浮现动画
const expandedProvince = ref('')
const childrenByProvince = ref<Record<string, Region[]>>({})
function childrenOf(code: string) {
  return childrenByProvince.value[code] ?? []
}
async function loadProvinceChildren(code: string) {
  if (childrenByProvince.value[code]) return
  try {
    const data = await api.region(code)
    childrenByProvince.value = { ...childrenByProvince.value, [code]: data.children }
  } catch {
    childrenByProvince.value = { ...childrenByProvince.value, [code]: [] }
  }
}
function toggleProvince(code: string) {
  if (expandedProvince.value === code) {
    expandedProvince.value = ''
    return
  }
  expandedProvince.value = code
  void loadProvinceChildren(code)
  // 只就地展开市级，不切换到详情，避免列表被替换掉
  scrollChildrenIntoView(code)
}
// 地图上点击省份时，列表同步展开
function selectRegion(code: string) {
  if (code && provinces.value.some((item) => item.code === code)) {
    expandedProvince.value = code
    void loadProvinceChildren(code)
  }
  choose(code)
}
function onQueryInput() {
  expandedProvince.value = ''
  if (selected.value) choose('')
}
watch(
  selected,
  () => {
    detail.clear()
    if (selected.value) void detail.refresh()
  },
  { immediate: true },
)
watch(
  () => services.sessionVersion.value,
  () => {
    me.value = null
    actionError.value = ''
    if (lightOpen.value) void checkIdentity()
  },
)
async function checkIdentity() {
  busy.value = true
  actionError.value = ''
  needsLogin.value = false
  me.value = null
  try {
    me.value = await api.me()
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) needsLogin.value = true
    else actionError.value = e instanceof Error ? e.message : '读取失败'
  } finally {
    busy.value = false
  }
}
function openLight() {
  lightOpen.value = true
  success.value = ''
  void checkIdentity()
}
async function demoLogin() {
  busy.value = true
  actionError.value = ''
  try {
    await services.demoLogin?.()
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : '演示登录失败'
  } finally {
    busy.value = false
  }
}
async function light() {
  busy.value = true
  actionError.value = ''
  try {
    const result = await api.light()
    if (me.value) me.value.lit = true
    success.value = result.created
      ? '点亮成功。谢谢你，让治理智慧被更多人看见。'
      : '你的社区已经点亮，无需重复操作。'
    void overview.refresh()
    if (selected.value) void detail.refresh()
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : '点亮失败'
    if (e instanceof ApiError && e.status === 401) needsLogin.value = true
  } finally {
    busy.value = false
  }
}
onMounted(() => {
  void overview.refresh()
  void stories.refresh()
  document.title = '社区 · 亿心通'
})
</script>

<template>
  <div class="community-page">
    <section class="community-intro container">
      <p class="eyebrow">COMMUNITY</p>
      <h1>看见每一处治理现场</h1>
      <p class="intro-copy">从一个好办法，到一座有温度的城市。让基层智慧，在这里相遇。</p>
      <StatePanel
        v-if="stories.loading.value || stories.error.value"
        compact
        :loading="stories.loading.value"
        :error="stories.error.value"
        @retry="stories.refresh"
      />
      <div v-else-if="highlights.length" class="story-grid">
        <RouterLink
          v-for="(story, i) in highlights"
          :key="story.id"
          :to="{ path: `/community/stories/${story.id}`, query: { returnTo: route.fullPath } }"
          class="story-card"
        >
          <div class="story-meta">
            <span>{{ story.regionName }} · {{ story.topic }}</span
            ><span class="story-number">0{{ i + 1 }}</span>
          </div>
          <h2>{{ story.title }}</h2>
          <p>{{ story.summary }}</p>
          <span class="story-link">走进治理现场 <span aria-hidden="true">↗</span></span>
        </RouterLink>
      </div>
      <StatePanel v-else compact empty="还没有发布的治理故事，期待新的实践在这里相遇。" />
    </section>

    <section class="map-section container" aria-labelledby="map-heading">
      <div class="map-heading">
        <div>
          <p class="eyebrow">SMALL LIGHTS, SHARED FUTURE</p>
          <h2 id="map-heading">治理点亮地图<span class="red-dot" aria-hidden="true"></span></h2>
          <p>点亮你所在的社区，发现身边的治理智慧。</p>
        </div>
        <button class="button primary" @click="openLight">
          <span aria-hidden="true">✧</span> 点亮我的社区
        </button>
      </div>
      <div v-if="overview.data.value?.demo" class="demo-notice">
        <span class="status-dot"></span> 当前为虚构数据演示，非真实治理成果。<button
          @click="infoOpen = true"
        >
          了解统计口径 ↗
        </button>
      </div>
      <StatePanel
        v-if="overview.loading.value || overview.error.value"
        :loading="overview.loading.value"
        :error="overview.error.value"
        @retry="overview.refresh"
      />
      <template v-else-if="overview.data.value">
        <div class="stats" aria-label="全国治理统计">
          <div>
            <span>已点亮社区</span
            ><strong
              >{{ overview.data.value.litCommunities.toLocaleString() }}<small>处</small></strong
            >
          </div>
          <div>
            <span>已点亮省级地区</span
            ><strong
              >{{ overview.data.value.litRegions }}<small>/ {{ provinces.length }}</small></strong
            >
          </div>
          <div>
            <span>已收录社区</span
            ><strong
              >{{ overview.data.value.totalCommunities.toLocaleString() }}<small>处</small></strong
            >
          </div>
          <div class="stat-note">
            <span class="status-dot"></span>
            <p>每一束微光<br />都是共治的力量</p>
          </div>
        </div>
        <div class="map-toolbar">
          <div class="segmented" role="group" aria-label="展示方式">
            <button
              :aria-pressed="tab === 'map'"
              :class="{ active: tab === 'map' }"
              @click="tab = 'map'"
            >
              全国地图</button
            ><button
              :aria-pressed="tab === 'list'"
              :class="{ active: tab === 'list' }"
              @click="tab = 'list'"
            >
              地区列表
            </button>
          </div>
          <button class="text-button" @click="infoOpen = true">
            <span aria-hidden="true">ⓘ</span> 点亮说明
          </button>
        </div>
        <div class="map-content" :class="{ 'list-mode': tab === 'list' }">
          <div v-if="tab === 'map'" class="map-main">
            <GovernanceMap
              :regions="overview.data.value.regions"
              :selected="selectedProvince"
              @select="selectRegion"
            />
            <div class="legend" aria-label="点亮数量颜色图例">
              <span>点亮数量</span
              ><span v-for="item in colorScale" :key="item.label"
                ><i :style="{ background: item.color }"></i>{{ item.label }}</span
              >
            </div>
          </div>
          <aside class="region-panel" aria-label="地区查询与详情">
            <div class="region-panel-head">
              <h3>{{ selected ? '地区详情' : '发现身边的微光' }}</h3>
              <button v-if="selected" class="text-button" @click="choose('')">返回全国 ↗</button
              ><span v-else class="muted">{{ provinces.length }} 个地区</span>
            </div>
            <label class="search-box"
              ><span aria-hidden="true">⌕</span
              ><input
                v-model="query"
                placeholder="搜索省、市或地区编码"
                aria-label="搜索省、市或地区编码"
                type="search"
                @input="onQueryInput"
            /></label>
            <label class="sr-only" for="region-select">选择地区</label
            ><select
              id="region-select"
              class="region-select"
              :value="selected"
              @change="choose(($event.target as HTMLSelectElement).value)"
            >
              <option value="">全国地区</option>
              <option
                v-for="region in overview.data.value.regions"
                :key="region.code"
                :value="region.code"
              >
                {{ region.name }}（{{ region.code }}）
              </option>
            </select>
            <template v-if="selected"
              ><StatePanel v-if="detail.loading.value" compact loading />
              <StatePanel v-else-if="detail.error.value" compact empty="暂无数据" />
              <div v-else-if="detail.data.value" class="region-detail">
                <p class="region-code">{{ detail.data.value.region.code }}</p>
                <h3>{{ detail.data.value.region.name }}</h3>
                <p class="region-count">
                  <strong>{{ detail.data.value.region.litCount }}</strong> /
                  {{ detail.data.value.region.total }} 处社区已点亮
                </p>
                <p v-if="!detail.data.value.region.total" class="empty-copy">
                  这里还没有收录社区数据，期待第一份治理实践。
                </p>
                <div v-if="detail.data.value.children.length" class="child-regions">
                  <button
                    v-for="child in detail.data.value.children"
                    :key="child.code"
                    @click="choose(child.code)"
                  >
                    {{ child.name }} <span>{{ child.litCount }} ↗</span>
                  </button>
                </div>
                <ul class="community-list">
                  <li v-for="place in detail.data.value.communities" :key="place.id">
                    <span>{{ place.name }}</span
                    ><span :class="place.lit ? 'lit-label' : 'muted'">{{
                      place.lit ? '已点亮' : '待点亮'
                    }}</span>
                  </li>
                </ul>
                <p v-if="detail.data.value.truncated" class="muted">
                  展示前 100 处社区，请选择下属地区缩小范围。
                </p>
              </div></template
            >
            <template v-else
              ><p class="list-label">地区 <span>已点亮 / 已收录</span></p>
              <div v-if="filtered.length" class="region-list">
                <template v-for="(region, i) in filtered" :key="region.code">
                  <button
                    class="region-row"
                    :class="{ 'region-row--open': expandedProvince === region.code }"
                    :data-region-code="region.code"
                    @click="toggleProvince(region.code)"
                  >
                    <span class="region-index">{{ String(i + 1).padStart(2, '0') }}</span
                    ><i :style="{ background: regionColor(region.total, region.litCount) }"></i
                    ><span>{{ region.name }}</span
                    ><strong>{{
                      region.total ? `${region.litCount} / ${region.total}` : '暂无数据'
                    }}</strong
                    ><span class="region-chevron" aria-hidden="true">›</span>
                  </button>
                  <div
                    v-if="expandedProvince === region.code && childrenOf(region.code).length"
                    class="region-children"
                    :data-region-children="region.code"
                  >
                    <button
                      v-for="(child, ci) in childrenOf(region.code)"
                      :key="child.code"
                      class="region-child"
                      :style="{ animationDelay: `${ci * 28}ms` }"
                      @click="choose(child.code)"
                    >
                      <i :style="{ background: regionColor(child.total, child.litCount) }"></i>
                      <span>{{ child.name }}</span>
                      <strong>{{
                        child.total ? `${child.litCount} / ${child.total}` : '暂无数据'
                      }}</strong>
                    </button>
                  </div>
                </template>
              </div>
              <StatePanel v-else compact empty="没有找到对应地区，试试其他名称或地区编码。"
            /></template>
          </aside>
        </div>
        <div class="map-footnote">
          <span
            >数据更新：{{ formatDate(overview.data.value.updatedAt) }} ·
            {{ overview.data.value.demo ? '虚构演示数据' : '公开社区统计' }}</span
          ><span
            >一处社区，一次点亮。<button class="text-button" @click="infoOpen = true">
              查看来源与口径
            </button></span
          >
        </div>
      </template>
    </section>
    <section class="community-closing container">
      <span aria-hidden="true">✳</span>
      <p>让每一份基层智慧，<br class="mobile-break" />成为照亮下一处社区的光。</p>
      <button class="text-button" @click="openLight">
        一起点亮 <span aria-hidden="true">↗</span>
      </button>
    </section>
  </div>

  <Modal :open="infoOpen" title="关于这张点亮地图" @close="infoOpen = false"
    ><div class="prose">
      <p>
        每一处已核验、允许公开展示的社区，首次点亮计为 1
        次。重复点击不会增加数量，省级数量由所属社区汇总。
      </p>
      <p>
        “暂无数据”表示尚未收录社区；“尚未点亮”表示已有收录、点亮数为 0。颜色按 1–9、10–29、30–49、50
        及以上分级。
      </p>
      <p><strong>统计来源</strong><br />{{ overview.data.value?.source || '等待数据接入' }}</p>
      <p>
        <strong>底图来源</strong><br />全国省级边界取自 Apache ECharts 4.9.0 省级 GeoJSON（2020，Apache-2.0）；点击省份放大的市级边界取自阿里云 DataV.GeoAtlas（
        <code>areas_v3</code> 边界数据）。均用于开发与设计核对，正式地图素材及最新行政区划待团队确认。
      </p>
      <p>本页面仅展示公开社区统计，不公开个人身份、私有对话或精确位置。</p>
    </div>
    <button class="button primary wide" @click="infoOpen = false">我知道了</button></Modal
  >
  <Modal :open="lightOpen" title="点亮我的社区" @close="lightOpen = false"
    ><StatePanel v-if="busy && !me" compact loading />
    <div v-else class="light-content">
      <template v-if="success"
        ><div class="success-symbol">✓</div>
        <h3>微光已汇入地图</h3>
        <p role="status">{{ success }}</p>
        <button class="button primary wide" @click="lightOpen = false">回到地图</button></template
      ><template v-else-if="needsLogin"
        ><p>登录并完成社区核验后，就能为你的社区点亮一束光。</p>
        <button class="button primary wide" @click="services.requestLogin">前往登录</button
        ><button
          v-if="overview.data.value?.demo && services.demoLogin"
          class="button secondary wide"
          :disabled="busy"
          @click="demoLogin"
        >
          使用虚构账户演示
        </button>
        <p v-if="overview.data.value?.demo" class="muted">
          演示账户仅操作本机虚构社区数据，不连接真实账户。
        </p></template
      ><template v-else-if="me"
        ><p class="eyebrow">MY COMMUNITY</p>
        <h3>{{ me.communityName || '尚未绑定社区' }}</h3>
        <p>{{ me.regionName }}</p>
        <template v-if="!me.verified"
          ><p>资质核验尚未通过或未绑定社区。只有管理员核验通过后才能点亮本人社区。</p>
          <RouterLink
            class="button secondary wide"
            :to="qualificationLink"
            @click="lightOpen = false"
            >提交资质核验</RouterLink
          ></template
        ><template v-else-if="me.lit"
          ><p class="lit-label">你的社区已经点亮。每处社区只计数一次。</p>
          <button class="button primary wide" @click="lightOpen = false">回到地图</button></template
        ><template v-else
          ><p>确认后将点亮这处已核验社区。地图仅展示公开社区名称与汇总数量。</p>
          <button class="button primary wide" :disabled="busy" @click="light">
            {{ busy ? '正在点亮…' : '确认点亮' }}
          </button></template
        ></template
      >
      <p v-if="actionError" role="alert" class="action-error">{{ actionError }}</p>
      <button
        v-if="actionError && !me && !needsLogin"
        class="button secondary wide"
        @click="checkIdentity"
      >
        重试
      </button>
    </div></Modal
  >
</template>

<style scoped src="./community.css"></style>
