<script setup lang="ts">
// 案例卡片（卡片视图）：地区（省·市，直辖市只显示市）·类型 / 标题 / 收益摘要 / 标签（设计稿"案例库-默认"）
import type { CaseListItem } from '../../types/cases'
import { formatRegionShort } from '../../utils/region'

defineProps<{ item: CaseListItem }>()
const emit = defineEmits<{ open: [item: CaseListItem] }>()
</script>

<template>
  <article class="case-card" tabindex="0" role="link" @click="emit('open', item)" @keydown.enter="emit('open', item)">
    <p class="case-card__meta">{{ formatRegionShort(item.province, item.city) }}<span class="case-card__category">{{ item.category }}</span></p>
    <h3 class="case-card__title">{{ item.title }}</h3>
    <p class="case-card__benefit">{{ item.benefit }}</p>
    <div v-if="item.tags.length" class="case-card__tags">
      <span v-for="t in item.tags.slice(0, 3)" :key="t" class="case-card__tag">{{ t }}</span>
    </div>
  </article>
</template>

<style scoped>
.case-card {
  display: flex;
  flex-direction: column;
  min-height: 196px;
  padding: 26px 28px 22px;
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: var(--color-surface);
  cursor: pointer;
  transition:
    border-color 140ms ease,
    box-shadow 140ms ease,
    transform 140ms ease;
}

.case-card:hover,
.case-card:focus-visible {
  border-color: #d8d3d4;
  box-shadow: 0 10px 28px rgb(23 20 21 / 0.08);
  transform: translateY(-2px);
}

.case-card__meta {
  margin: 0 0 12px;
  color: var(--color-muted);
  font-size: 13px;
}

.case-card__category {
  margin-left: 10px;
}

.case-card__title {
  display: -webkit-box;
  margin: 0 0 10px;
  overflow: hidden;
  color: var(--color-ink);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.case-card__benefit {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  color: var(--color-muted);
  font-size: 14px;
  line-height: 1.7;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.case-card__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
  padding-top: 16px;
}

.case-card__tag {
  padding: 4px 12px;
  border-radius: 999px;
  color: var(--color-muted);
  font-size: 12px;
  background: #f3f1f2;
}
</style>
