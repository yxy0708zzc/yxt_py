<script setup lang="ts">
// 概览：数字卡 + 使用趋势折线图 + 待办入口。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { init, use, type EChartsType } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { manageApi, type ManageMetrics, type ManageOverview } from '../api'
import { useManageStore } from '../stores'

use([LineChart, GridComponent, TooltipComponent, LegendComponent, SVGRenderer])

type MetricKey = keyof ManageMetrics['series']

const METRICS: { key: MetricKey; label: string; color: string }[] = [
  { key: 'logins', label: '登录次数', color: '#8a1d26' },
  { key: 'activeUsers', label: '活跃账号', color: '#b5713c' },
  { key: 'messages', label: '消息条数', color: '#3f6f8f' },
  { key: 'documents', label: '文件产出', color: '#4f7d5b' },
  { key: 'newUsers', label: '新增账号', color: '#7a5c9e' },
  { key: 'cases', label: '案例投稿', color: '#8c6a2f' },
]

const RANGES = [
  { days: 7, label: '近 7 天' },
  { days: 14, label: '近 14 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
]

const store = useManageStore()
const router = useRouter()
const data = ref<ManageOverview | null>(null)
const metrics = ref<ManageMetrics | null>(null)
const loading = ref(true)
const chartLoading = ref(true)
const error = ref('')

const rangeDays = ref(14)
const customFrom = ref('')
const customTo = ref('')
const active = ref<MetricKey[]>(['logins', 'messages', 'documents'])

const host = ref<HTMLDivElement | null>(null)
let chart: EChartsType | undefined
let observer: ResizeObserver | undefined

const cards = [
  { key: 'users', label: '账号', hint: '全部注册账号' },
  { key: 'organizations', label: '组织', hint: '一级组织数' },
  { key: 'conversations', label: '对话', hint: '累计会话' },
  { key: 'documents', label: '文档', hint: '累计产出' },
] as const

const todos = [
  { key: 'application', label: '使用申请', to: '/manage/reviews?tab=applications' },
  { key: 'qualification', label: '资质核验', to: '/manage/reviews?tab=qualifications' },
  { key: 'case', label: '案例审核', to: '/manage/reviews?tab=cases' },
] as const

const activeMetrics = computed(() => METRICS.filter((item) => active.value.includes(item.key)))

function dayString(offsetDays: number) {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function rangeParams() {
  if (customFrom.value && customTo.value) return { from: customFrom.value, to: customTo.value }
  return { from: dayString(1 - rangeDays.value), to: dayString(0) }
}

function pickRange(days: number) {
  rangeDays.value = days
  customFrom.value = ''
  customTo.value = ''
  void loadMetrics()
}

function applyCustom() {
  if (!customFrom.value || !customTo.value) return
  void loadMetrics()
}

function toggleMetric(key: MetricKey) {
  if (active.value.includes(key)) {
    if (active.value.length === 1) return
    active.value = active.value.filter((item) => item !== key)
  } else {
    active.value = [...active.value, key]
  }
}

function renderChart() {
  if (!host.value || !metrics.value) return
  if (!chart) {
    chart = init(host.value, undefined, { renderer: 'svg' })
    observer = new ResizeObserver(() => chart?.resize())
    observer.observe(host.value)
  }
  const source = metrics.value
  const short = source.days.map((day) => day.slice(5))
  chart.setOption(
    {
      grid: { top: 28, right: 18, bottom: 26, left: 40 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(36,31,34,0.92)',
        borderWidth: 0,
        textStyle: { color: '#f5f1f3', fontSize: 12 },
      },
      legend: { show: false },
      xAxis: {
        type: 'category',
        data: short,
        boundaryGap: false,
        axisLine: { lineStyle: { color: '#e6dfe2' } },
        axisTick: { show: false },
        axisLabel: { color: '#8a8589', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: '#f4eff1' } },
        axisLabel: { color: '#8a8589', fontSize: 11 },
      },
      series: activeMetrics.value.map((item) => ({
        name: item.label,
        type: 'line',
        smooth: false,
        symbol: 'circle',
        symbolSize: 5,
        showSymbol: source.days.length <= 31,
        data: source.series[item.key],
        itemStyle: { color: item.color },
        lineStyle: { width: 2 },
        areaStyle: { opacity: 0.08 },
      })),
      animationDuration: 320,
    },
    { notMerge: true },
  )
}

async function loadMetrics() {
  chartLoading.value = true
  error.value = ''
  try {
    metrics.value = await manageApi.metrics(rangeParams())
    await nextTick()
    renderChart()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '趋势数据加载失败'
  } finally {
    chartLoading.value = false
  }
}

async function load() {
  loading.value = true
  const ok = await store.ensure()
  if (!ok) {
    await router.replace('/manage/login')
    return
  }
  try {
    data.value = await manageApi.overview()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
  await loadMetrics()
}

watch(active, async () => {
  await nextTick()
  renderChart()
})

onMounted(load)

onBeforeUnmount(() => {
  observer?.disconnect()
  chart?.dispose()
  chart = undefined
})
</script>

<template>
  <section class="dashboard">
    <header class="dashboard__head">
      <div>
        <h1>概览</h1>
        <p>平台管理员：{{ store.user?.username || '—' }}</p>
      </div>
      <div class="dashboard__ranges">
        <button
          v-for="item in RANGES"
          :key="item.days"
          type="button"
          :class="{ 'is-active': !customFrom && rangeDays === item.days }"
          @click="pickRange(item.days)"
        >
          {{ item.label }}
        </button>
        <span class="dashboard__custom">
          <input v-model="customFrom" type="date" aria-label="开始日期" />
          <i>—</i>
          <input v-model="customTo" type="date" aria-label="结束日期" />
          <button type="button" class="is-apply" @click="applyCustom">查询</button>
        </span>
      </div>
    </header>

    <p v-if="error" class="dashboard__state is-error" role="alert">{{ error }}</p>

    <template v-if="data">
      <div class="dashboard__cards">
        <article v-for="card in cards" :key="card.key" class="stat">
          <span>{{ card.label }}</span>
          <strong>{{ data.counts[card.key] }}</strong>
          <small>{{ card.hint }}</small>
        </article>
      </div>

      <article class="panel chart">
        <header class="chart__head">
          <div>
            <h2>使用趋势</h2>
            <p v-if="metrics">{{ metrics.from }} 至 {{ metrics.to }} · 按自然日统计</p>
          </div>
          <div class="chart__picks">
            <button
              v-for="item in METRICS"
              :key="item.key"
              type="button"
              :class="{ 'is-on': active.includes(item.key) }"
              :style="{ '--dot': item.color }"
              @click="toggleMetric(item.key)"
            >
              <i />
              {{ item.label }}
            </button>
          </div>
        </header>

        <div ref="host" class="chart__canvas" role="img" aria-label="使用趋势折线图" />
        <p v-if="chartLoading" class="chart__state">加载中…</p>

        <dl v-if="metrics" class="chart__totals">
          <div v-for="item in activeMetrics" :key="item.key">
            <dt>{{ item.label }}</dt>
            <dd>{{ metrics.totals[item.key] }}</dd>
          </div>
        </dl>
      </article>

      <div class="dashboard__grid">
        <article class="panel">
          <h2>待办（{{ data.pendingTotal ?? 0 }}）</h2>
          <RouterLink v-for="todo in todos" :key="todo.key" :to="todo.to" class="todo">
            <span>{{ todo.label }}</span>
            <em :class="{ 'is-zero': !(data.pending[todo.key] ?? 0) }">
              {{ data.pending[todo.key] ?? 0 }}
            </em>
          </RouterLink>
          <p class="panel__hint">通过后立即对用户生效；拒绝会附上原因并通知本人。</p>
        </article>

        <article class="panel">
          <h2>当前配置</h2>
          <dl class="settings">
            <div><dt>模型</dt><dd>{{ data.settings.model }}</dd></div>
            <div><dt>并发生成数</dt><dd>{{ data.settings.concurrency }}</dd></div>
          </dl>
          <p class="panel__hint">修改配置请编辑服务端 <code>.env</code> 后重启后端。</p>
        </article>

        <article class="panel">
          <h2>快捷入口</h2>
          <div class="quick">
            <RouterLink to="/manage/reviews?tab=applications">审批开户</RouterLink>
            <RouterLink to="/manage/reviews?tab=qualifications">核验资质</RouterLink>
            <RouterLink to="/manage/reviews?tab=cases">发布案例</RouterLink>
            <RouterLink to="/manage/accounts">账号管理</RouterLink>
            <RouterLink to="/manage/orgs">组织管理</RouterLink>
          </div>
        </article>
      </div>
    </template>
    <p v-else-if="loading" class="dashboard__state">加载中…</p>
  </section>
</template>

<style scoped>
/* 概览页样式：数字卡 / 趋势图 / 待办三栏 */
.dashboard__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
  flex-wrap: wrap;
}
.dashboard__head h1 {
  margin: 0;
  font-size: 22px;
}
.dashboard__head p {
  margin: 4px 0 0;
  color: #8a8589;
  font-size: 13px;
}
.dashboard__ranges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.dashboard__ranges > button {
  padding: 6px 12px;
  border: 1px solid #e6dfe2;
  border-radius: 8px;
  background: #fff;
  color: #5d565a;
  font-size: 12.5px;
  cursor: pointer;
}
.dashboard__ranges > button.is-active {
  border-color: #8a1d26;
  background: #8a1d26;
  color: #fff;
}
.dashboard__custom {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding-left: 8px;
  border-left: 1px solid #e6dfe2;
}
.dashboard__custom input {
  padding: 5px 7px;
  border: 1px solid #e6dfe2;
  border-radius: 7px;
  color: #5d565a;
  font-size: 12px;
}
.dashboard__custom i {
  color: #b3aaaf;
  font-size: 11px;
  font-style: normal;
}
.dashboard__custom button.is-apply {
  padding: 6px 12px;
  border: 0;
  border-radius: 7px;
  background: #2c2530;
  color: #fff;
  font-size: 12.5px;
  cursor: pointer;
}
.dashboard__state {
  color: #8a8589;
  font-size: 14px;
}
.dashboard__state.is-error {
  color: #c94f63;
}
.dashboard__cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
@media (max-width: 1080px) {
  .dashboard__cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.stat {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 18px;
  border-radius: 12px;
  background: #fff;
}
.stat span {
  color: #8a8589;
  font-size: 13px;
}
.stat strong {
  font-size: 28px;
  line-height: 1.1;
}
.stat small {
  color: #b3aaaf;
  font-size: 12px;
}
.panel {
  padding: 18px;
  border-radius: 12px;
  background: #fff;
}
.panel h2 {
  margin: 0 0 12px;
  font-size: 15px;
}
.chart {
  margin-top: 14px;
}
.chart__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.chart__head h2 {
  margin: 0;
}
.chart__head p {
  margin: 3px 0 0;
  color: #a2948f;
  font-size: 12px;
}
.chart__picks {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.chart__picks button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border: 1px solid #e6dfe2;
  border-radius: 999px;
  background: #fff;
  color: #8a8589;
  font-size: 12px;
  cursor: pointer;
}
.chart__picks button i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d9d2d5;
}
.chart__picks button.is-on {
  border-color: transparent;
  background: #f6f2f4;
  color: #3d363a;
}
.chart__picks button.is-on i {
  background: var(--dot);
}
.chart__canvas {
  height: 280px;
  margin-top: 10px;
}
.chart__state {
  margin: 0;
  color: #8a8589;
  font-size: 12px;
}
.chart__totals {
  display: flex;
  gap: 26px;
  flex-wrap: wrap;
  margin: 6px 0 0;
  padding-top: 12px;
  border-top: 1px solid #f4eff1;
}
.chart__totals div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.chart__totals dt {
  color: #8a8589;
  font-size: 12px;
}
.chart__totals dd {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}
.dashboard__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  margin-top: 14px;
  align-items: start;
}
@media (max-width: 1080px) {
  .dashboard__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
.panel__hint {
  margin: 12px 0 0;
  color: #8a8589;
  font-size: 12px;
  line-height: 1.7;
}
.todo {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 2px;
  border-bottom: 1px solid #f4eff1;
  color: #3d363a;
  font-size: 14px;
  text-decoration: none;
}
.todo:last-of-type {
  border-bottom: none;
}
.todo:hover {
  color: #8a3b48;
}
.todo em {
  min-width: 26px;
  padding: 1px 8px;
  border-radius: 999px;
  background: #fbeff1;
  color: #8a3b48;
  font-size: 12px;
  font-style: normal;
  text-align: center;
}
.todo em.is-zero {
  background: #f4f1f2;
  color: #a89fa3;
}
.settings {
  margin: 0;
}
.settings div {
  display: flex;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid #f4eff1;
  font-size: 13px;
}
.settings div:last-child {
  border-bottom: none;
}
.settings dt {
  color: #8a8589;
}
.settings dd {
  margin: 0;
  font-weight: 600;
}
.quick {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.quick a {
  padding: 8px 14px;
  border: 1px solid #e6dfe2;
  border-radius: 8px;
  color: #4a4448;
  font-size: 13px;
  text-decoration: none;
}
.quick a:hover {
  border-color: #8a3b48;
  color: #8a3b48;
}
code {
  padding: 1px 5px;
  border-radius: 4px;
  background: #f4f1f2;
  font-size: 12px;
}
</style>
