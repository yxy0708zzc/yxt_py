<script setup lang="ts">
// 地区级联选择：省 → 地级市（→ 区县可选）；数据源 = 区划代码字典（frontend/src/mock/regions.json 副本）
import { computed } from 'vue'
import dict from '../../mock/regions.json'

export interface RegionSelection {
  province: string
  city: string
  district: string | null
  region_code: string
}

interface DistrictEntry extends Array<string> {
  0: string
  1: string
}

interface CityEntry {
  code: string
  name: string
  districts: DistrictEntry[]
}

interface ProvinceEntry {
  code: string
  name: string
  cities: CityEntry[]
}

const props = defineProps<{
  province: string
  city: string
  district?: string | null
}>()

const emit = defineEmits<{ change: [sel: RegionSelection] }>()

const provinces = dict.provinces as ProvinceEntry[]

const cities = computed<CityEntry[]>(() => provinces.find((p) => p.name === props.province)?.cities ?? [])
const districts = computed<DistrictEntry[]>(() => cities.value.find((c) => c.name === props.city)?.districts ?? [])

function onProvince(e: Event) {
  const name = (e.target as HTMLSelectElement).value
  const p = provinces.find((x) => x.name === name)
  const firstCity = p?.cities[0]
  if (!p || !firstCity) return
  emit('change', { province: p.name, city: firstCity.name, district: null, region_code: firstCity.code })
}

function onCity(e: Event) {
  const name = (e.target as HTMLSelectElement).value
  const c = cities.value.find((x) => x.name === name)
  if (!c) return
  emit('change', { province: props.province, city: c.name, district: null, region_code: c.code })
}

function onDistrict(e: Event) {
  const name = (e.target as HTMLSelectElement).value
  const c = cities.value.find((x) => x.name === props.city)
  if (!c) return
  emit('change', { province: props.province, city: props.city, district: name || null, region_code: c.code })
}
</script>

<template>
  <div class="region-cascader">
    <select class="region-cascader__select" :value="province" aria-label="省份" @change="onProvince">
      <option value="" disabled>选择省份</option>
      <option v-for="p in provinces" :key="p.code" :value="p.name">{{ p.name }}</option>
    </select>
    <select class="region-cascader__select" :value="city" aria-label="地级市" @change="onCity">
      <option value="" disabled>选择城市</option>
      <option v-for="c in cities" :key="c.code" :value="c.name">{{ c.name }}</option>
    </select>
    <select class="region-cascader__select" :value="district ?? ''" aria-label="区县（可选）" @change="onDistrict">
      <option value="">区县（可选）</option>
      <option v-for="d in districts" :key="d[0]" :value="d[1]">{{ d[1] }}</option>
    </select>
  </div>
</template>

<style scoped>
.region-cascader {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.region-cascader__select {
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  color: var(--color-ink);
  font-size: 14px;
  background: var(--color-surface);
  cursor: pointer;
}

.region-cascader__select:focus {
  border-color: var(--color-brand);
  outline: none;
}

@media (max-width: 560px) {
  .region-cascader {
    grid-template-columns: 1fr;
  }
}
</style>
