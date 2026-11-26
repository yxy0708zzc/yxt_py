<script setup lang="ts">
// 案例表格（列表视图）：分类（标签列）/ 标题 / 收益 / 地区 四列（设计稿"案例库-列表"）
import type { CaseListItem } from '../../types/cases'

defineProps<{ items: CaseListItem[] }>()
const emit = defineEmits<{ open: [item: CaseListItem] }>()

function regionLabel(item: CaseListItem): string {
  return `${item.province} · ${item.district ?? item.city}`
}
</script>

<template>
  <div class="case-table__scroll">
    <table class="case-table">
      <thead>
        <tr>
          <th class="case-table__th case-table__th--tags" scope="col">分类</th>
          <th class="case-table__th case-table__th--title" scope="col">标题</th>
          <th class="case-table__th case-table__th--benefit" scope="col">收益</th>
          <th class="case-table__th case-table__th--region" scope="col">地区</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in items" :key="item.id" class="case-table__row" tabindex="0" @click="emit('open', item)" @keydown.enter="emit('open', item)">
          <td class="case-table__td case-table__td--tags">
            <span v-for="t in item.tags.slice(0, 2)" :key="t" class="case-table__tag">{{ t }}</span>
          </td>
          <td class="case-table__td case-table__td--title">{{ item.title }}</td>
          <td class="case-table__td case-table__td--benefit">{{ item.benefit }}</td>
          <td class="case-table__td case-table__td--region">
            {{ regionLabel(item) }} <span class="case-table__category">{{ item.category }}</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.case-table__scroll {
  overflow-x: auto;
}

.case-table {
  width: 100%;
  min-width: 760px;
  border-collapse: collapse;
}

.case-table__th {
  padding: 14px 16px;
  border-bottom: 2px solid var(--color-ink);
  color: var(--color-ink);
  font-size: 15px;
  font-weight: 700;
  text-align: left;
}

.case-table__th--tags {
  width: 190px;
}

.case-table__th--title {
  width: 24%;
}

.case-table__th--region {
  width: 210px;
}

.case-table__row {
  cursor: pointer;
  transition: background 120ms ease;
}

.case-table__row:hover,
.case-table__row:focus-visible {
  background: #faf9f9;
}

.case-table__td {
  padding: 20px 16px;
  border-bottom: 1px solid var(--color-border);
  vertical-align: middle;
}

.case-table__td--tags {
  white-space: nowrap;
}

.case-table__tag {
  display: inline-block;
  margin-right: 8px;
  padding: 4px 12px;
  border-radius: 999px;
  color: var(--color-muted);
  font-size: 12px;
  background: #f3f1f2;
}

.case-table__td--title {
  color: var(--color-ink);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
}

.case-table__td--benefit {
  color: var(--color-muted);
  font-size: 14px;
  line-height: 1.7;
}

.case-table__td--region {
  color: var(--color-muted);
  font-size: 14px;
  white-space: nowrap;
}

.case-table__category {
  margin-left: 4px;
}
</style>
