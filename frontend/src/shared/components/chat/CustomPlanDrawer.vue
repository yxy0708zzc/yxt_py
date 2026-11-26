<script setup lang="ts">
import { ChevronRight, X } from 'lucide-vue-next'
import { nextTick, onBeforeUnmount, reactive, ref, useId, watch } from 'vue'
import type { PlanCustomization } from '../../types/chat'
import { createEmptyPlanCustomization } from '../../utils/planCustomization'
import { usePageDraft } from '../../utils/pageDraft'

const props = defineProps<{
  open: boolean
  initialLocation?: string
  draftKey?: string
}>()

const emit = defineEmits<{
  close: []
  submit: [details: PlanCustomization]
}>()

const titleId = useId()
const dialog = ref<HTMLDialogElement | null>(null)
const problemField = ref<HTMLTextAreaElement | null>(null)
const planDraft = usePageDraft('custom-plan', () => createEmptyPlanCustomization())
const form = planDraft.form
const errors = reactive({ problemDescription: '', location: '' })
let previousFocus: HTMLElement | null = null

watch(
  () => props.open,
  async (open) => {
    await nextTick()
    if (open) {
      if (!form.location && props.initialLocation) form.location = props.initialLocation
      if (!dialog.value?.open) {
        previousFocus = document.activeElement as HTMLElement | null
        dialog.value?.showModal()
      }
      await nextTick()
      problemField.value?.focus()
    } else if (dialog.value?.open) {
      dialog.value.close()
      previousFocus?.focus()
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  dialog.value?.close()
  previousFocus?.focus()
})

function closeDrawer() {
  emit('close')
}

function resetForm() {
  planDraft.replace(createEmptyPlanCustomization(props.initialLocation), true)
  errors.problemDescription = ''
  errors.location = ''
  void nextTick(() => problemField.value?.focus())
}

function submitForm() {
  errors.problemDescription = form.problemDescription.trim() ? '' : '请填写需要解决的问题'
  errors.location = form.location.trim() ? '' : '请填写问题所在地区或社区'
  if (errors.problemDescription || errors.location) {
    void nextTick(() => problemField.value?.focus())
    return
  }

  emit('submit', {
    problemDescription: form.problemDescription.trim(),
    location: form.location.trim(),
    stakeholders: form.stakeholders.trim(),
    constraints: form.constraints.trim(),
    expectedOutcome: form.expectedOutcome.trim(),
    timeline: form.timeline.trim(),
    budget: form.budget.trim(),
    communityProfile: form.communityProfile.trim(),
  })
}
</script>

<template>
  <dialog
    ref="dialog"
    class="plan-drawer"
    :aria-labelledby="titleId"
    @cancel.prevent="closeDrawer"
    @click="
      (event) => {
        if (event.target === dialog) closeDrawer()
      }
    "
  >
    <header class="plan-drawer__header">
      <h2 :id="titleId">定制方案填写</h2>
      <button type="button" aria-label="关闭定制方案填写" @click="closeDrawer">
        <X :size="24" />
      </button>
    </header>

    <form class="plan-form" novalidate @submit.prevent="submitForm">
      <div class="plan-form__body">
        <div class="plan-field plan-field--textarea">
          <label for="plan-problem"><span>*</span>问题描述：</label>
          <div>
            <textarea
              id="plan-problem"
              ref="problemField"
              v-model="form.problemDescription"
              rows="4"
              maxlength="800"
              placeholder="例如：老旧小区停车难、乱停车占道影响消防与居民出行。"
              :aria-invalid="Boolean(errors.problemDescription)"
              :aria-describedby="errors.problemDescription ? 'plan-problem-error' : undefined"
              @input="errors.problemDescription = ''"
            />
            <small v-if="errors.problemDescription" id="plan-problem-error" class="field-error">{{
              errors.problemDescription
            }}</small>
          </div>
        </div>

        <div class="plan-field">
          <label for="plan-location"><span>*</span>地理位置：</label>
          <div>
            <input
              id="plan-location"
              v-model="form.location"
              maxlength="120"
              placeholder="例如：北京市海淀区 XX 街道 XX 社区"
              :aria-invalid="Boolean(errors.location)"
              :aria-describedby="errors.location ? 'plan-location-error' : undefined"
              @input="errors.location = ''"
            />
            <small v-if="errors.location" id="plan-location-error" class="field-error">{{
              errors.location
            }}</small>
          </div>
        </div>

        <div class="plan-field">
          <label for="plan-stakeholders">利益相关方：</label>
          <input
            id="plan-stakeholders"
            v-model="form.stakeholders"
            maxlength="300"
            placeholder="例如：居民、业委会、物业、街道及相关职能部门"
          />
        </div>

        <div class="plan-field">
          <label for="plan-constraints">约束条件：</label>
          <input
            id="plan-constraints"
            v-model="form.constraints"
            maxlength="300"
            placeholder="例如：场地有限、居民意见分歧、政策或时间限制"
          />
        </div>

        <div class="plan-field plan-field--textarea plan-field--result">
          <label for="plan-outcome">期望结果：</label>
          <textarea
            id="plan-outcome"
            v-model="form.expectedOutcome"
            rows="3"
            maxlength="400"
            placeholder="例如：形成可执行的协商方案，并明确责任人与验收标准"
          />
        </div>

        <details class="plan-section">
          <summary>
            <span>期望时间线 / 预算 <b>（可选）</b></span
            ><ChevronRight :size="22" />
          </summary>
          <div class="plan-section__content plan-section__grid">
            <label for="plan-timeline">期望时间线</label>
            <input
              id="plan-timeline"
              v-model="form.timeline"
              maxlength="120"
              placeholder="例如：三个月内完成首轮治理"
            />
            <label for="plan-budget">预算范围</label>
            <input
              id="plan-budget"
              v-model="form.budget"
              maxlength="120"
              placeholder="例如：5 万元以内或暂未确定"
            />
          </div>
        </details>

        <details class="plan-section">
          <summary>
            <span>社区基本信息 <b>（可选，但强烈推荐）</b></span
            ><ChevronRight :size="22" />
          </summary>
          <div class="plan-section__content">
            <label class="sr-only" for="plan-community">社区基本信息</label>
            <textarea
              id="plan-community"
              v-model="form.communityProfile"
              rows="5"
              maxlength="600"
              placeholder="可填写人口规模、年龄结构、社区资源、既往处理情况等，帮助智能体给出更贴合实际的方案。"
            />
          </div>
        </details>
      </div>

      <footer class="plan-form__actions">
        <button class="plan-button plan-button--secondary" type="button" @click="resetForm">
          重置信息
        </button>
        <button class="plan-button plan-button--secondary" type="button" @click="closeDrawer">
          取消
        </button>
        <button class="plan-button plan-button--primary" type="submit">提交</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.plan-drawer {
  inset: 0 0 0 auto;
  width: min(724px, 100vw);
  max-width: none;
  height: 100dvh;
  max-height: none;
  margin: 0 0 0 auto;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 20px 0 0 20px;
  color: #1c1a1f;
  background: #fff;
  box-shadow: -18px 0 48px rgba(20, 12, 14, 0.18);
}
.plan-drawer[open] {
  display: grid;
  grid-template-rows: 80px minmax(0, 1fr);
}
.plan-drawer::backdrop {
  background: rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(18px);
}
.plan-drawer__header {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 40px;
}
.plan-drawer__header h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: 24px;
  font-weight: 800;
}
.plan-drawer__header button {
  position: absolute;
  top: 16px;
  right: 20px;
  display: grid;
  width: 42px;
  height: 42px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: #111;
  background: transparent;
  cursor: pointer;
}
.plan-drawer__header button:hover {
  background: #f4f4f4;
}
.plan-form {
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr) auto;
}
.plan-form__body {
  min-height: 0;
  overflow-y: auto;
  padding: 10px 40px 28px;
}
.plan-field {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  align-items: start;
  gap: 14px;
  margin-bottom: 18px;
}
.plan-field > label {
  padding-top: 12px;
  font-size: 14px;
  font-weight: 650;
  text-align: right;
}
.plan-field > label span {
  margin-right: 3px;
  color: #a40011;
}
.plan-field > div {
  min-width: 0;
}
.plan-field input,
.plan-field textarea,
.plan-section input,
.plan-section textarea {
  display: block;
  width: 100%;
  padding: 10px 16px;
  border: 1px solid #e1e1e1;
  border-radius: 10px;
  outline: none;
  color: #292526;
  background: #fff;
  font: inherit;
  line-height: 1.55;
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
}
.plan-field input,
.plan-section input {
  min-height: 42px;
}
.plan-field textarea,
.plan-section textarea {
  resize: vertical;
}
.plan-field--textarea textarea {
  min-height: 95px;
}
.plan-field--result textarea {
  min-height: 72px;
}
.plan-field input:focus,
.plan-field textarea:focus,
.plan-section input:focus,
.plan-section textarea:focus {
  border-color: #a40011;
  box-shadow: 0 0 0 3px rgba(164, 0, 17, 0.1);
}
.plan-field input[aria-invalid='true'],
.plan-field textarea[aria-invalid='true'] {
  border-color: #c81623;
}
.plan-field input::placeholder,
.plan-field textarea::placeholder,
.plan-section input::placeholder,
.plan-section textarea::placeholder {
  color: #b3b3b3;
}
.field-error {
  display: block;
  margin: 5px 3px 0;
  color: #b30819;
  font-size: 12px;
}
.plan-section {
  margin-top: 12px;
  background: #f4f4f4;
}
.plan-section summary {
  display: flex;
  min-height: 48px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 16px 0 20px;
  font-size: 14px;
  font-weight: 650;
  list-style: none;
  cursor: pointer;
}
.plan-section summary::-webkit-details-marker {
  display: none;
}
.plan-section summary b {
  color: #a40011;
  font-weight: 650;
}
.plan-section summary svg {
  flex: 0 0 auto;
  transition: transform 160ms ease;
}
.plan-section[open] summary svg {
  transform: rotate(90deg);
}
.plan-section__content {
  padding: 4px 20px 20px;
}
.plan-section__grid {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}
.plan-section__grid label {
  font-size: 13px;
  font-weight: 600;
}
.plan-form__actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 18px 40px 20px;
  background: #fff;
  box-shadow: 0 -12px 24px rgba(255, 255, 255, 0.92);
}
.plan-button {
  min-height: 42px;
  padding: 0 30px;
  border-radius: 999px;
  font: inherit;
  font-size: 14px;
  font-weight: 650;
  cursor: pointer;
}
.plan-button--secondary {
  border: 1px solid #dedede;
  color: #1c1a1f;
  background: #fff;
}
.plan-button--secondary:hover {
  border-color: #a40011;
  color: #a40011;
}
.plan-button--primary {
  min-width: 100px;
  border: 0;
  color: #fff;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 8px 11px rgba(164, 0, 17, 0.28);
}
.plan-button--primary:hover {
  background: #920303;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
@media (max-width: 640px) {
  .plan-drawer {
    width: 100vw;
    border-radius: 0;
  }
  .plan-drawer__header {
    padding-inline: 20px;
  }
  .plan-drawer__header h2 {
    font-size: 21px;
  }
  .plan-form__body {
    padding: 8px 18px 24px;
  }
  .plan-field {
    grid-template-columns: 1fr;
    gap: 7px;
    margin-bottom: 16px;
  }
  .plan-field > label {
    padding: 0;
    text-align: left;
  }
  .plan-section__grid {
    grid-template-columns: 1fr;
    gap: 7px;
  }
  .plan-section__grid input + label {
    margin-top: 5px;
  }
  .plan-form__actions {
    gap: 8px;
    padding: 14px 12px;
  }
  .plan-button {
    flex: 1;
    padding-inline: 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .plan-section summary svg,
  .plan-field input,
  .plan-field textarea,
  .plan-section input,
  .plan-section textarea {
    transition: none;
  }
}
</style>
