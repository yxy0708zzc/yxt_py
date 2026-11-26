<script setup lang="ts">
import { computed, nextTick, ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { init, registerMap, use, type EChartsType } from 'echarts/core'
import { MapChart } from 'echarts/charts'
import { TooltipComponent, GeoComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import type { Region } from './api'
import { regionColor } from './colors'
import { appPath } from '../../shared/utils/appPath'
use([MapChart, TooltipComponent, GeoComponent, SVGRenderer])
const props = defineProps<{ regions: Region[]; selected: string }>()
const emit = defineEmits<{ select: [code: string] }>()
const host = ref<HTMLDivElement>(),
  error = ref(''),
  loading = ref(true)
let chart: EChartsType | undefined,
  resize: ResizeObserver | undefined,
  controller: AbortController | undefined

// 省级放大层：点击省份后就地放大到地图上层，展示该省的市级边界
const focusCode = ref('')
const focusHost = ref<HTMLDivElement | null>(null)
const focusLoading = ref(false)
const focusError = ref('')
let focusChart: EChartsType | undefined
let focusSeq = 0
let focusCityCode = ''
let focusGeo: { features: Array<{ properties: { adcode: number; name: string } }> } | undefined
const provinceGeo = new Map<string, unknown>()
const focusRegion = computed(() => props.regions.find((r) => r.code === focusCode.value))
const focusChildren = computed(() =>
  props.regions.filter((r) => r.level === 'city' && r.parentCode === focusCode.value),
)

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && focusCode.value) closeFocus()
}

function closeFocus() {
  focusCode.value = ''
  focusSeq += 1
  focusCityCode = ''
  focusGeo = undefined
  focusChart?.dispose()
  focusChart = undefined
  chart?.setOption({ tooltip: { show: true } })
}

function buildFocusData(geo: { features: Array<{ properties: { adcode: number; name: string } }> }) {
  const byCode = new Map(focusChildren.value.map((r) => [r.code, r]))
  const items = geo.features.map((feature) => {
    const code = String(feature.properties.adcode)
    const region = byCode.get(code)
    return {
      name: feature.properties.name,
      code,
      value: region?.litCount ?? 0,
      itemStyle: {
        areaColor: region ? regionColor(region.total, region.litCount) : '#f4f4f6',
        borderColor: '#dededf',
        borderWidth: 1.1,
      },
    }
  })
  // 选中市排到最后绘制，保证整圈描边覆盖在相邻区域之上，颜色与粗细一致
  const index = items.findIndex((item) => item.code === focusCityCode)
  if (index >= 0) {
    const [selected] = items.splice(index, 1)
    selected.itemStyle.borderColor = '#b53340'
    selected.itemStyle.borderWidth = 2
    items.push(selected)
  }
  return items
}

function renderFocus(geo: { features: Array<{ properties: { adcode: number; name: string } }> }) {
  if (!focusChart) return
  const byCode = new Map(focusChildren.value.map((r) => [r.code, r]))
  focusChart.setOption({
    animation: true,
    animationDuration: 320,
    tooltip: {
      trigger: 'item',
      renderMode: 'richText',
      formatter: (params: unknown) => {
        const p = params as { name: string; data?: { code?: string } }
        const r = p.data?.code ? byCode.get(p.data.code) : undefined
        return r
          ? `${r.name}\n${r.total ? `已点亮 ${r.litCount} / ${r.total} 处社区` : '暂无社区数据'}\n点击查看城市详情`
          : `${p.name}\n暂无社区数据`
      },
    },
    series: [
      {
        type: 'map',
        map: `yxt-province-${focusCode.value}`,
        roam: false,
        selectedMode: false,
        layoutCenter: ['50%', '50%'],
        layoutSize: '96%',
        label: { show: false },
        itemStyle: { areaColor: '#f4f4f6', borderColor: '#dededf', borderWidth: 1.1 },
        emphasis: {
          label: { show: false },
          itemStyle: { areaColor: '#b53340', borderColor: '#e2aab3', borderWidth: 1.6 },
        },
        data: buildFocusData(geo),
      },
    ],
  })
}

async function openFocus(code: string) {
  const province = props.regions.find((r) => r.code === code)
  if (!province || province.level !== 'province') return
  const seq = ++focusSeq
  focusCode.value = code
  focusLoading.value = true
  focusError.value = ''
  focusCityCode = ''
  // 全国图缩成右上角缩略图，悬停不再弹提示
  chart?.setOption({ tooltip: { show: false } })
  await nextTick()
  if (!focusHost.value) return
  focusChart?.dispose()
  focusChart = init(focusHost.value, undefined, { renderer: 'svg' })
  focusChart.on('click', (params) => {
    const cityCode = (params.data as { code?: string } | undefined)?.code
    if (!cityCode) return
    // 只切换右侧详情，保持放大视图；选中城市只用描边表示，不改填充
    focusCityCode = cityCode
    emit('select', cityCode)
    if (focusGeo) focusChart?.setOption({ series: [{ data: buildFocusData(focusGeo) }] })
  })
  // 点省图空白处也回到全国视图
  focusChart.getZr().on('click', (event) => {
    if (!event.target) closeFocus()
  })
  try {
    // 已加载过的省直接复用，不再发请求
    type ProvinceGeo = Parameters<typeof renderFocus>[0]
    let geo = provinceGeo.get(code) as ProvinceGeo | undefined
    if (!geo) {
      const response = await fetch(appPath(`/maps/provinces/${code}.json`))
      if (!response.ok) throw new Error()
      geo = (await response.json()) as ProvinceGeo
      provinceGeo.set(code, geo)
    }
    if (seq !== focusSeq || !focusChart) return
    registerMap(`yxt-province-${code}`, geo as unknown as Parameters<typeof registerMap>[1])
    focusGeo = geo
    renderFocus(geo)
  } catch {
    if (seq !== focusSeq) return
    focusError.value = '该地区暂无市级边界数据'
  } finally {
    if (seq === focusSeq) focusLoading.value = false
  }
}
function render() {
  if (!chart) return
  chart.setOption({
    animation: false,
    tooltip: {
      trigger: 'item',
      renderMode: 'richText',
      formatter: (params: unknown) => {
        const p = params as { name: string; data?: { code: string } }
        const r = props.regions.find((r) => r.code === p.data?.code)
        return r
          ? `${r.name}\n${r.total ? `已点亮 ${r.litCount} / ${r.total} 处社区` : '暂无社区数据'}\n点击查看地区`
          : '暂无数据'
      },
    },
    series: [
      {
        type: 'map',
        map: 'yxt-china',
        nameProperty: 'id',
        roam: false,
        selectedMode: false,
        layoutCenter: ['49%', '49%'],
        layoutSize: '99%',
        label: { show: false },
        itemStyle: { borderColor: '#fff', borderWidth: 1.2 },
        emphasis: {
          label: { show: false },
          itemStyle: { areaColor: '#b53340', borderColor: '#e2aab3', borderWidth: 1.5 },
        },
        data: props.regions
          .filter((r) => r.level === 'province')
          .map((r) => ({
            name: r.code,
            code: r.code,
            value: r.litCount,
            itemStyle: {
              areaColor: regionColor(r.total, r.litCount),
              borderColor: props.selected === r.code ? '#e0a9b2' : '#fff',
              borderWidth: props.selected === r.code ? 2 : 1.2,
            },
          })),
      },
    ],
  })
}
async function load() {
  controller?.abort()
  controller = new AbortController()
  loading.value = true
  error.value = ''
  try {
    const response = await fetch(appPath('/maps/china.json'), { signal: controller.signal })
    if (!response.ok) throw new Error()
    const geo = await response.json()
    if (!Array.isArray(geo.features) || geo.features.length !== 34) throw new Error()
    registerMap('yxt-china', geo)
    if (!host.value) return
    chart?.dispose()
    chart = init(host.value, undefined, { renderer: 'svg' })
    render()
    chart.on('click', (params) => {
      // 已放大时，全国缩略图上任意点击都回到全国视图
      if (focusCode.value) {
        closeFocus()
        return
      }
      const code = (params.data as { code?: string } | undefined)?.code
      if (!code) return
      void openFocus(code)
      emit('select', code)
    })
    resize?.disconnect()
    resize = new ResizeObserver(() => chart?.resize())
    resize.observe(host.value)
  } catch (e) {
    if (!(e instanceof DOMException && e.name === 'AbortError'))
      error.value = '地图资源加载失败，仍可使用右侧地区列表。'
  } finally {
    loading.value = false
  }
}
watch(() => [props.regions, props.selected], render, { deep: true })
onMounted(() => {
  void load()
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  controller?.abort()
  resize?.disconnect()
  chart?.dispose()
  focusChart?.dispose()
})
</script>
<template>
  <div class="map-wrap">
    <div
      ref="host"
      class="map-canvas"
      :class="{ 'is-mini': !!focusCode }"
      :title="focusCode ? '点击返回全国视图' : undefined"
      role="img"
      aria-label="全国省级治理点亮分布图，深红色表示更多社区已点亮。可通过地区选择器访问相同数据。"
    ></div>
    <div v-if="loading || error" class="map-overlay" role="status">
      <p>{{ error || '正在加载全国地图…' }}</p>
      <button v-if="error" class="button secondary" @click="load">重试地图</button>
    </div>
    <span v-if="focusCode" class="map-mini-hint">点击右上角返回全国</span>
    <div v-if="focusCode" class="map-backdrop" @click="closeFocus"></div>
    <Transition name="province-pop">
      <div v-if="focusCode" class="map-focus" @click.stop>
        <div class="map-focus__head">
          <strong>{{ focusRegion?.name }}</strong>
          <span>{{ focusRegion?.litCount }} / {{ focusRegion?.total }} 处已点亮</span>
          <button
            class="map-focus__close"
            type="button"
            aria-label="返回全国视图"
            @click="closeFocus"
          >
            返回全国
          </button>
        </div>
        <div ref="focusHost" class="map-focus__canvas"></div>
        <p class="map-focus__hint">
          {{
            focusError ||
            (focusLoading ? '正在载入市级边界…' : '点击城市查看详情 · 点空白处返回全国')
          }}
        </p>
      </div>
    </Transition>
    <span class="map-caption">全国省级分布 · 点击地区查看详情</span>
  </div>
</template>

<style scoped>
.map-wrap {
  position: relative;
  min-width: 0;
}
.map-canvas {
  position: relative;
  z-index: 1;
  width: 100%;
  height: var(--map-canvas-h, 438px);
  transform-origin: 100% 0;
  transition:
    transform 0.36s cubic-bezier(0.22, 0.85, 0.25, 1),
    border-color 0.24s ease;
}
/* 全国图按比例缩到右上角，成为可点击返回的缩略图 */
.map-canvas.is-mini {
  z-index: 7;
  overflow: hidden;
  border: 0;
  border-radius: 10px;
  background: #f8f8fa;
  cursor: zoom-out;
  transform: scale(0.26);
}
.map-canvas.is-mini:hover {
  border-color: #dfccd3;
}
.map-mini-hint {
  position: absolute;
  top: calc(var(--map-canvas-h, 438px) * 0.26 + 14px);
  right: 4px;
  font-size: 9px;
  color: #aaa1a6;
  pointer-events: none;
}
/* 放大层之外的空白：点击即回全国 */
.map-backdrop {
  position: absolute;
  inset: 0;
  z-index: 5;
  cursor: zoom-out;
}
.map-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  background: #f8f8faf0;
  font-size: 13px;
  color: #89868b;
}
.map-caption {
  display: block;
  text-align: center;
  font-size: 10px;
  color: #aaa1a6;
  margin: 4px 0 22px;
}
/* 省级放大层：约占地图一半大小，浮在地图上方 */
.map-focus {
  position: absolute;
  z-index: 6;
  top: 50%;
  left: 46%;
  display: flex;
  width: min(56%, 400px);
  height: 74%;
  flex-direction: column;
  box-sizing: border-box;
  padding: 12px 14px 8px;
  border: 0;
  border-radius: 14px;
  background: #f8f8fa;
  transform: translate(-50%, -50%);
}
.map-focus__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.map-focus__head strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--red, #920303);
}
.map-focus__head span {
  font-size: 10px;
  color: #8b7e87;
}
.map-focus__close {
  margin-left: auto;
  padding: 0;
  border: 0;
  color: #8d777c;
  background: transparent;
  font: inherit;
  font-size: 9px;
  line-height: 1;
  cursor: pointer;
}
.map-focus__close:hover {
  color: var(--red, #920303);
}
.map-focus__canvas {
  min-height: 0;
  flex: 1 1 auto;
}
.map-focus__hint {
  margin: 0;
  text-align: center;
  font-size: 9px;
  color: #aaa1a6;
}
/* 放大浮现：随全国图缩到角落的同时，省图按比例放大到正常大小 */
.province-pop-enter-active,
.province-pop-leave-active {
  transition:
    opacity 0.26s ease,
    transform 0.36s cubic-bezier(0.22, 0.85, 0.25, 1);
}
.province-pop-enter-from,
.province-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.52);
}
.button {
  min-height: 42px;
  padding: 11px 21px;
  border: 1px solid #dfdadd;
  border-radius: 24px;
  background: #fff;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
}
.button:hover {
  background: #fbf4f4;
}
@media (max-width: 640px) {
  .map-focus {
    width: min(88%, 300px);
    height: 86%;
    padding: 10px 10px 6px;
    border-radius: 12px;
  }
}
@media (max-width: 480px) {
  .map-caption {
    font-size: 9px;
    margin-bottom: 16px;
  }
}
</style>
