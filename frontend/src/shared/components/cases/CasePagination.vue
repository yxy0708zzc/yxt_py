<script setup lang="ts">
// 分页：前一页 / 页码 / … / 后一页（设计稿底部样式）
import { computed } from 'vue'

const props = defineProps<{ page: number; pageSize: number; total: number }>()
const emit = defineEmits<{ change: [page: number] }>()

const pageCount = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))

/** 页码窗口：首页、末页、当前页±1，中间省略（对齐设计稿 "1 2 3 4 … 20"） */
const pages = computed<(number | '…')[]>(() => {
  const count = pageCount.value
  const cur = props.page
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1)
  const set = new Set<number>([1, 2, 3, 4, cur - 1, cur, cur + 1, count].filter((p) => p >= 1 && p <= count))
  const sorted = [...set].sort((a, b) => a - b)
  const out: (number | '…')[] = []
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push('…')
    out.push(sorted[i])
  }
  return out
})

function go(p: number) {
  if (p >= 1 && p <= pageCount.value && p !== props.page) emit('change', p)
}
</script>

<template>
  <nav v-if="total > 0" class="case-pagination" aria-label="分页">
    <button type="button" class="case-pagination__nav" :disabled="page <= 1" @click="go(page - 1)">&lt; 前一页</button>
    <template v-for="(p, i) in pages" :key="i">
      <span v-if="p === '…'" class="case-pagination__ellipsis">…</span>
      <button
        v-else
        type="button"
        class="case-pagination__page"
        :class="{ 'case-pagination__page--active': p === page }"
        :aria-current="p === page ? 'page' : undefined"
        @click="go(p)"
      >
        {{ p }}
      </button>
    </template>
    <button type="button" class="case-pagination__nav" :disabled="page >= pageCount" @click="go(page + 1)">后一页 &gt;</button>
  </nav>
</template>

<style scoped>
.case-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding-block: 28px;
}

.case-pagination__nav,
.case-pagination__page {
  min-width: 36px;
  height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: 8px;
  color: var(--color-ink);
  font-size: 14px;
  background: transparent;
  cursor: pointer;
}

.case-pagination__page:hover:not(.case-pagination__page--active),
.case-pagination__nav:hover:not(:disabled) {
  background: #f3f1f2;
}

.case-pagination__page--active {
  color: #ffffff;
  background: var(--color-ink);
  cursor: default;
}

.case-pagination__nav:disabled {
  color: #c4bfc0;
  cursor: not-allowed;
}

.case-pagination__ellipsis {
  min-width: 20px;
  color: var(--color-muted);
  text-align: center;
}
</style>
