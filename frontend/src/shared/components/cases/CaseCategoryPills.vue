<script setup lang="ts">
// 分类筛选胶囊：可见 N 个 + "+N" 展开其余（设计稿：全部 + 8 个 + "+12"）
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ALL_CATEGORY } from '../../config/caseCategories'

const props = withDefaults(
  defineProps<{
    categories: string[]
    /** 各分类案例数（可选，仅用于展示） */
    counts?: Record<string, number>
    modelValue: string
    /** 可见分类胶囊数（不含"全部"），默认 8 对齐设计稿 */
    maxVisible?: number
  }>(),
  { counts: () => ({}), maxVisible: 8 },
)

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const expanded = ref(false)
const rootEl = ref<HTMLElement | null>(null)

const visible = computed(() => props.categories.slice(0, props.maxVisible))
const hidden = computed(() => props.categories.slice(props.maxVisible))

function select(name: string) {
  emit('update:modelValue', name)
  expanded.value = false
}

function onDocClick(e: MouseEvent) {
  if (rootEl.value && !rootEl.value.contains(e.target as Node)) expanded.value = false
}

onMounted(() => document.addEventListener('click', onDocClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <div ref="rootEl" class="case-pills">
    <button
      type="button"
      class="case-pills__pill"
      :class="{ 'case-pills__pill--active': modelValue === ALL_CATEGORY }"
      @click="select(ALL_CATEGORY)"
    >
      {{ ALL_CATEGORY }}
    </button>
    <button
      v-for="c in visible"
      :key="c"
      type="button"
      class="case-pills__pill"
      :class="{ 'case-pills__pill--active': modelValue === c }"
      @click="select(c)"
    >
      {{ c }}
    </button>
    <div v-if="hidden.length" class="case-pills__more">
      <button
        type="button"
        class="case-pills__pill case-pills__pill--more"
        :class="{ 'case-pills__pill--active': hidden.includes(modelValue) }"
        :aria-expanded="expanded"
        @click.stop="expanded = !expanded"
      >
        +{{ hidden.length }}
      </button>
      <div v-if="expanded" class="case-pills__panel" role="menu">
        <button
          v-for="c in hidden"
          :key="c"
          type="button"
          class="case-pills__panel-item"
          :class="{ 'case-pills__panel-item--active': modelValue === c }"
          role="menuitem"
          @click="select(c)"
        >
          {{ c }}<span v-if="counts[c]" class="case-pills__count">{{ counts[c] }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.case-pills {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.case-pills__pill {
  padding: 9px 22px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-ink);
  font-size: 15px;
  white-space: nowrap;
  background: var(--color-surface);
  cursor: pointer;
  transition:
    border-color 120ms ease,
    color 120ms ease,
    background 120ms ease;
}

.case-pills__pill:hover {
  border-color: var(--color-ink);
}

.case-pills__pill--active,
.case-pills__pill--active:hover {
  border-color: var(--color-ink);
  color: #ffffff;
  background: var(--color-ink);
}

.case-pills__more {
  position: relative;
}

.case-pills__panel {
  position: absolute;
  z-index: 30;
  top: calc(100% + 10px);
  right: 0;
  display: grid;
  grid-template-columns: repeat(2, max-content);
  gap: 10px 14px;
  min-width: 240px;
  max-height: 320px;
  padding: 16px;
  overflow-y: auto;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface);
  box-shadow: 0 12px 32px rgb(23 20 21 / 0.12);
}

.case-pills__panel-item {
  padding: 8px 16px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-ink);
  font-size: 14px;
  text-align: left;
  white-space: nowrap;
  background: var(--color-surface);
  cursor: pointer;
}

.case-pills__panel-item:hover {
  border-color: var(--color-ink);
}

.case-pills__panel-item--active {
  border-color: var(--color-ink);
  color: #ffffff;
  background: var(--color-ink);
}

.case-pills__count {
  margin-left: 6px;
  color: var(--color-muted);
  font-size: 12px;
}

.case-pills__panel-item--active .case-pills__count {
  color: #d9d6d7;
}

@media (max-width: 768px) {
  .case-pills {
    flex-wrap: nowrap;
    max-width: 100%;
    min-width: 0;
    gap: 8px;
    padding-bottom: 4px;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }

  .case-pills__pill {
    padding: 7px 16px;
    font-size: 14px;
  }

  .case-pills__panel {
    grid-template-columns: 1fr;
    min-width: 180px;
  }
}
</style>
