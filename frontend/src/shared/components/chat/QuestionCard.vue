<script setup lang="ts">
// 问题卡片：一张卡片最多 5 题，逐题翻页作答，每题可跳过、可自己填写。
// 回答只用于本次对话，不写回个人档案。
import { computed, reactive, ref } from 'vue'
import type { ChatAnswer, ChatQuestion, ChatQuestionCard } from '../../types/chat'

const props = defineProps<{
  card: ChatQuestionCard
  readonly?: boolean
  disabled?: boolean
  /** 已提交的回答（只读态回填） */
  answers?: ChatAnswer[]
}>()
const emit = defineEmits<{ submit: [answers: ChatAnswer[]] }>()

const page = ref(0)
// 容错：历史数据可能把 questions 存成了数组或缺失，不能因为一条旧消息就整页崩掉
const questions = computed<ChatQuestion[]>(() => {
  const list = props.card?.questions
  if (Array.isArray(list)) return list
  if (Array.isArray(props.card)) return props.card as unknown as ChatQuestion[]
  return []
})
const current = computed(() => questions.value[page.value] ?? null)
const total = computed(() => questions.value.length)

type Draft = { picked: string[]; custom: string }
const drafts = reactive<Record<string, Draft>>({})
for (const question of questions.value) {
  drafts[question.id] = { picked: [], custom: '' }
}

/** 只读态：用已提交的回答回显 */
const submitted = computed(() => {
  const map = new Map<string, ChatAnswer>()
  for (const answer of props.answers ?? []) map.set(answer.questionId, answer)
  return map
})

function answerOf(questionId: string): ChatAnswer | undefined {
  return submitted.value.get(questionId)
}

function draftOf(questionId: string): Draft {
  return drafts[questionId] ?? { picked: [], custom: '' }
}

function pick(questionId: string, value: string, multi: boolean | undefined) {
  if (props.readonly || props.disabled) return
  const draft = draftOf(questionId)
  if (multi) {
    draft.picked = draft.picked.includes(value)
      ? draft.picked.filter((item) => item !== value)
      : [...draft.picked, value]
  } else {
    draft.picked = draft.picked[0] === value ? [] : [value]
  }
}

function typeCustom(questionId: string, text: string) {
  const draft = draftOf(questionId)
  draft.custom = text
  if (text.trim()) draft.picked = []
}

function isPicked(questionId: string, value: string) {
  return draftOf(questionId).picked.includes(value)
}

function hasAnswer(questionId: string) {
  const draft = draftOf(questionId)
  return draft.picked.length > 0 || Boolean(draft.custom.trim())
}

const allSkipped = computed(() => questions.value.every((item) => !hasAnswer(item.id)))

function collect(): ChatAnswer[] {
  return questions.value.map((question) => {
    const draft = draftOf(question.id)
    const custom = draft.custom.trim()
    if (custom) return { questionId: question.id, value: custom, kind: 'custom' as const }
    if (draft.picked.length) {
      const labels = draft.picked
        .map((value) => question.options.find((option) => option.value === value)?.label ?? value)
        .join('、')
      return { questionId: question.id, value: labels, kind: 'option' as const }
    }
    return { questionId: question.id, value: '', kind: 'skipped' as const }
  })
}

function submit() {
  if (props.readonly || props.disabled) return
  emit('submit', collect())
}

function skipAll() {
  if (props.readonly || props.disabled) return
  emit(
    'submit',
    questions.value.map((question) => ({
      questionId: question.id,
      value: '',
      kind: 'skipped' as const,
    })),
  )
}

function go(delta: number) {
  const next = page.value + delta
  if (next >= 0 && next < total.value) page.value = next
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowLeft') go(-1)
  if (event.key === 'ArrowRight') go(1)
}

// ---------------------------------------------------------------- 折叠摘要
const expanded = ref(false)
const answeredCount = computed(
  () =>
    questions.value.filter((question) => {
      const answer = answerOf(question.id)
      return Boolean(answer && answer.kind !== 'skipped')
    }).length,
)
const skippedCount = computed(() => total.value - answeredCount.value)
const summaryText = computed(() => {
  if (answeredCount.value === 0) return `已跳过 ${total.value} 项`
  if (skippedCount.value === 0) return `已补充 ${answeredCount.value} 项`
  return `已补充 ${answeredCount.value} 项，跳过 ${skippedCount.value} 项`
})
</script>

<template>
  <!-- 只读：折叠成一行摘要，展开后看每题答案 -->
  <section
    v-if="readonly"
    class="question-card question-card--summary"
    :class="{ 'is-expanded': expanded }"
  >
    <button
      type="button"
      class="question-card__summary"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <span class="question-card__check" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor"
          stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </span>
      <span class="question-card__summary-text">{{ summaryText }}</span>
      <span class="question-card__toggle">{{ expanded ? '收起' : '查看回答' }}</span>
    </button>
    <div class="question-card__bar is-complete" aria-hidden="true"><i></i></div>
    <ul v-if="expanded" class="question-card__answers">
      <li v-for="question in questions" :key="question.id">
        <span class="question-card__answers-q">{{ question.question }}</span>
        <span
          class="question-card__answers-a"
          :class="{
            'is-skipped': !answerOf(question.id) || answerOf(question.id)!.kind === 'skipped',
          }"
        >
          {{
            answerOf(question.id) && answerOf(question.id)!.kind !== 'skipped'
              ? answerOf(question.id)!.value
              : '已跳过'
          }}
        </span>
      </li>
    </ul>
  </section>

  <!-- 未提交：逐题翻页作答 -->
  <section v-else class="question-card" @keydown="onKeydown">
    <header class="question-card__head">
      <span class="question-card__badge">需要确认</span>
      <span v-if="card.intro" class="question-card__intro">{{ card.intro }}</span>
      <span class="question-card__progress">{{ page + 1 }} / {{ total }}</span>
    </header>
    <div class="question-card__bar" aria-hidden="true">
      <i :style="{ width: `${((page + 1) / total) * 100}%` }"></i>
    </div>

    <div v-if="current" class="question-card__body">
      <p class="question-card__question">{{ current.question }}</p>
      <p v-if="current.why" class="question-card__why">{{ current.why }}</p>

      <template>
        <div class="question-card__options" role="group" :aria-label="current.question">
          <button
            v-for="option in current.options"
            :key="option.value"
            type="button"
            class="question-card__option"
            :class="{ 'is-picked': isPicked(current.id, option.value) }"
            :disabled="disabled"
            @click="pick(current.id, option.value, current.multiSelect)"
          >
            {{ option.label }}
          </button>
        </div>
        <input
          v-if="current.allowCustom !== false"
          class="question-card__custom"
          type="text"
          maxlength="120"
          :value="draftOf(current.id).custom"
          :placeholder="current.customHint || '其他情况，请补充…'"
          :disabled="disabled"
          @input="typeCustom(current.id, ($event.target as HTMLInputElement).value)"
        />
      </template>
    </div>

    <footer class="question-card__foot">
      <template>
        <button type="button" class="question-card__ghost" :disabled="page === 0" @click="go(-1)">
          上一题
        </button>
        <span class="question-card__hint">可选填，不想答就跳过</span>
        <button type="button" class="question-card__ghost" :disabled="disabled" @click="skipAll">
          全部跳过
        </button>
        <button
          v-if="page < total - 1"
          type="button"
          class="question-card__primary"
          :disabled="disabled"
          @click="go(1)"
        >
          下一题
        </button>
        <button
          v-else
          type="button"
          class="question-card__primary"
          :disabled="disabled || allSkipped"
          @click="submit"
        >
          {{ allSkipped ? '请先选择或补充' : '提交' }}
        </button>
      </template>
    </footer>
  </section>
</template>

<style scoped>
.question-card {
  margin: 12px 0 4px;
  padding: 16px 18px 14px;
  border: 1px solid #f0dfe2;
  border-radius: 14px;
  background: #fffafb;
}
/* ---- 只读：一行摘要 + 可展开明细 ---- */
.question-card--summary {
  padding: 10px 14px 0;
  border-color: #ece7e9;
  background: #fbfafb;
}
.question-card__summary {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 2px 0 10px;
  border: 0;
  background: none;
  cursor: pointer;
  text-align: left;
}
.question-card__check {
  display: grid;
  width: 18px;
  height: 18px;
  flex: none;
  place-items: center;
  border-radius: 50%;
  color: #fff;
  background: #b9b2b5;
}
.question-card__summary-text {
  flex: 1;
  color: #5b565c;
  font-size: 13px;
}
.question-card__toggle {
  flex: none;
  color: var(--color-brand, #920303);
  font-size: 12px;
}
.question-card__summary:hover .question-card__toggle {
  text-decoration: underline;
}
.question-card__bar.is-complete {
  margin-bottom: 0;
}
.question-card__bar.is-complete i {
  width: 100%;
}
.question-card__answers {
  display: grid;
  gap: 2px;
  margin: 10px 0;
  padding: 0;
  list-style: none;
}
.question-card__answers li {
  padding: 8px 0;
  border-top: 1px dashed #ece5e7;
  font-size: 13px;
  line-height: 1.6;
}
.question-card__answers-q {
  display: block;
  color: #8d8689;
}
.question-card__answers-a {
  display: block;
  margin-top: 2px;
  color: #2c282d;
}
.question-card__answers-a.is-skipped {
  color: #b0a9ac;
}
.question-card__head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.question-card__badge {
  padding: 2px 9px;
  border-radius: 999px;
  color: #fff;
  background: var(--color-brand, #920303);
  font-size: 11px;
  font-weight: 600;
}
.question-card__intro {
  overflow: hidden;
  flex: 1;
  color: #6d676c;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.question-card__progress {
  margin-left: auto;
  color: #a19a9d;
  font-size: 12px;
}
.question-card__bar {
  height: 3px;
  margin-bottom: 14px;
  overflow: hidden;
  border-radius: 999px;
  background: #f2e7e9;
}
.question-card__bar i {
  display: block;
  height: 100%;
  background: var(--color-brand, #920303);
  transition: width 0.24s ease;
}
.question-card__question {
  margin: 0 0 4px;
  color: #1c1a1f;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.6;
}
.question-card__why {
  margin: 0 0 12px;
  color: #9b9498;
  font-size: 12px;
  line-height: 1.6;
}
.question-card__options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}
.question-card__option {
  padding: 8px 16px;
  border: 1px solid #e6dcdf;
  border-radius: 999px;
  color: #3c373d;
  background: #fff;
  font-size: 13px;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    color 0.14s ease,
    background 0.14s ease;
}
.question-card__option:hover {
  border-color: var(--color-brand, #920303);
  color: var(--color-brand, #920303);
}
.question-card__option.is-picked {
  border-color: var(--color-brand, #920303);
  color: #fff;
  background: var(--color-brand, #920303);
}
.question-card__option:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.question-card__custom {
  width: 100%;
  min-height: 38px;
  padding: 8px 12px;
  border: 1px solid #e6dcdf;
  border-radius: 9px;
  background: #fff;
  font: inherit;
  font-size: 13px;
  outline: none;
}
.question-card__custom:focus {
  border-color: var(--color-brand, #920303);
  box-shadow: 0 0 0 3px rgba(146, 3, 3, 0.07);
}
.question-card__bar.is-complete i {
  width: 100%;
}
.question-card__foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.question-card__hint {
  flex: 1;
  color: #a9a2a5;
  font-size: 11px;
}
.question-card__ghost {
  padding: 7px 14px;
  border: 1px solid #e6dcdf;
  border-radius: 999px;
  color: #5b565c;
  background: #fff;
  font-size: 12px;
  cursor: pointer;
}
.question-card__ghost:hover:not(:disabled) {
  border-color: #b9aeb2;
}
.question-card__ghost:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.question-card__primary {
  padding: 8px 20px;
  border: 0;
  border-radius: 999px;
  color: #fff;
  background: linear-gradient(135deg, #a40011, #c81623);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.question-card__primary:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
