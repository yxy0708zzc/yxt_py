<script setup lang="ts">
// 关键词搜索框（page-map 要求搜索；设计稿未展示搜索框，已登记 plan Q2，默认实现）
import { Search } from 'lucide-vue-next'
import { toRef, watch } from 'vue'
import { usePageDraft } from '../../utils/pageDraft'

const props = defineProps<{ modelValue: string; placeholder?: string }>()
const emit = defineEmits<{
  'update:modelValue': [value: string]
  search: [value: string]
}>()

const searchDraft = usePageDraft('case-search', () => ({
  text: props.modelValue,
  applied: props.modelValue,
}))
if (searchDraft.form.applied !== props.modelValue)
  searchDraft.replace({ text: props.modelValue, applied: props.modelValue })
const text = toRef(searchDraft.form, 'text')
watch(
  () => props.modelValue,
  (v) => {
    if (v !== text.value) text.value = v
    searchDraft.form.applied = v
  },
)

function submit() {
  searchDraft.form.applied = text.value.trim()
  emit('update:modelValue', text.value.trim())
  emit('search', text.value.trim())
}

function clear() {
  text.value = ''
  submit()
}
</script>

<template>
  <form class="case-search" role="search" @submit.prevent="submit">
    <Search class="case-search__icon" :size="17" aria-hidden="true" />
    <input
      v-model="text"
      class="case-search__input"
      type="search"
      :placeholder="placeholder ?? '搜索案例标题、标签、正文关键词'"
      aria-label="搜索案例"
      maxlength="50"
    />
    <button
      v-if="text"
      type="button"
      class="case-search__clear"
      aria-label="清空搜索"
      @click="clear"
    >
      ×
    </button>
    <button type="submit" class="case-search__submit">搜索</button>
  </form>
</template>

<style scoped>
.case-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 520px;
  padding: 4px 4px 4px 14px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  transition: border-color 120ms ease;
}

.case-search:focus-within {
  border-color: var(--color-brand);
}

.case-search__icon {
  flex: none;
  color: var(--color-muted);
}

.case-search__input {
  min-width: 0;
  flex: 1;
  border: none;
  outline: none;
  color: var(--color-ink);
  font-size: 14px;
  background: transparent;
}

.case-search__input::placeholder {
  color: #b7b2b3;
}

.case-search__input::-webkit-search-cancel-button {
  display: none;
}

.case-search__clear {
  flex: none;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 50%;
  color: var(--color-muted);
  font-size: 16px;
  line-height: 1;
  background: #f3f1f2;
  cursor: pointer;
}

.case-search__submit {
  flex: none;
  padding: 8px 20px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  font-size: 14px;
  background: var(--color-brand);
  cursor: pointer;
  transition: background 120ms ease;
}

.case-search__submit:hover {
  background: var(--color-brand-dark);
}
</style>
