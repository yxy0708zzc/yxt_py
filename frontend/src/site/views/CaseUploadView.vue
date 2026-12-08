<script setup lang="ts">
// 上传 / 编辑我的案例（设计稿"案例库-上传我的案例"、"新建案例"系列）
// 新建：/cases/upload；编辑（驳回后修改等）：/cases/upload?edit=<id>，提交后重新进入审核（契约 §4.4）
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { casesApi } from '../../shared/api/cases'
import AuthPromptModal from '../../shared/components/cases/AuthPromptModal.vue'
import CaseRegionCascader from '../../shared/components/cases/CaseRegionCascader.vue'
import type { RegionSelection } from '../../shared/components/cases/CaseRegionCascader.vue'
import { CASE_CATEGORIES } from '../../shared/config/caseCategories'
import { useAuthStore } from '../../shared/stores/auth'
import type { CasePayload } from '../../shared/types/cases'
import { usePageDraft } from '../../shared/utils/pageDraft'
import { listReturnDestination, qualificationDestination } from '../../shared/utils/navigationFlow'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const { isLoggedIn } = storeToRefs(auth)
const loginOpen = ref(true)

// embedded = 嵌入「我的案例」右侧面板：不跳转路由，用事件交回父组件
const props = withDefaults(
  defineProps<{ embedded?: boolean; editCaseId?: string | null }>(),
  { embedded: false, editCaseId: null },
)
const emit = defineEmits<{
  (event: 'close'): void
  (event: 'saved', id?: string): void
}>()

const editId = computed(() => {
  if (props.editCaseId) return props.editCaseId
  const v = route.query.edit
  return typeof v === 'string' && v ? v : null
})
const isEdit = computed(() => editId.value !== null)

const caseDraft = usePageDraft(
  () => `case-upload:${editId.value || 'new'}`,
  () => ({
    title: '',
    province: '',
    city: '',
    district: null as string | null,
    region_code: '',
    category: '',
    body: '',
    tagsInput: '',
    extra_info: '',
  }),
)
const form = caseDraft.form
const qualificationLink = computed(() => qualificationDestination(auth.user))
const owner = auth.user?.id
let disposed = false
let loadRevision = 0
let returnTimer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => {
  disposed = true
  loadRevision++
  clearTimeout(returnTimer)
})

const loadingExisting = ref(false)
const submitting = ref(false)
const submitted = ref(false)
const error = ref<string | null>(null)
const fieldErrors = reactive<Record<string, string>>({})
const docHint = ref<string | null>(null)

watch(
  editId,
  async (id) => {
    const revision = ++loadRevision
    submitted.value = false
    error.value = null
    loadingExisting.value = false
    clearTimeout(returnTimer)
    if (!id) return
    loadingExisting.value = true
    try {
      const c = await casesApi.getMyCase(id)
      if (revision !== loadRevision || disposed || auth.user?.id !== owner || caseDraft.hasDraft())
        return
      form.title = c.title
      form.province = c.province
      form.city = c.city
      form.district = c.district
      form.region_code = c.region_code
      form.category = c.category
      form.body = c.body
      form.tagsInput = c.tags.join('，')
      form.extra_info = c.extra_info ?? ''
    } catch (e) {
      if (revision !== loadRevision || disposed) return
      error.value = e instanceof Error ? e.message : '加载案例失败'
    } finally {
      if (revision === loadRevision) loadingExisting.value = false
    }
  },
  { immediate: true },
)

function onRegion(sel: RegionSelection) {
  form.province = sel.province
  form.city = sel.city
  form.district = sel.district
  form.region_code = sel.region_code
}

function parseTags(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/[,，、;；\s]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ].slice(0, 8)
}

/** 上传文档：.md/.txt 本地读取填入正文；其他格式提示（docx 解析接口后置，契约 §4.5） */
function onPickDoc(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  docHint.value = null
  const name = file.name.toLowerCase()
  if (name.endsWith('.md') || name.endsWith('.txt')) {
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result ?? '').trim()
      if (text) {
        form.body = form.body ? `${form.body}\n\n${text}` : text
        docHint.value = `已读取「${file.name}」内容到正文`
      }
    }
    reader.onerror = () => {
      docHint.value = '文件读取失败，请重试或直接粘贴文本'
    }
    reader.readAsText(file)
  } else {
    docHint.value = '暂支持 .md / .txt 文档；其他格式请直接粘贴文本（docx 解析能力建设中）'
  }
}

function validate(): boolean {
  fieldErrors.title = form.title.trim()
    ? form.title.trim().length > 100
      ? '标题不能超过 100 字'
      : ''
    : '请填写案例标题'
  fieldErrors.region = form.region_code ? '' : '请选择所在地区（省 + 地级市）'
  fieldErrors.category = form.category ? '' : '请选择案例类型'
  const bodyLen = form.body.trim().length
  fieldErrors.body = bodyLen
    ? bodyLen < 200
      ? `正文过短（当前 ${bodyLen} 字，至少 200 字）`
      : ''
    : '请填写案例内容'
  return !fieldErrors.title && !fieldErrors.region && !fieldErrors.category && !fieldErrors.body
}

async function submit() {
  if (submitting.value || submitted.value || loadingExisting.value) return
  submitting.value = true
  error.value = null
  try {
    await auth.verifySession()
    if (disposed || auth.user?.id !== owner) return
    if (!auth.isQualified) {
      error.value = '上传案例需管理员资质核验通过'
      return
    }
    if (!validate()) return
    const payload: CasePayload = {
      title: form.title.trim(),
      province: form.province,
      city: form.city,
      district: form.district,
      region_code: form.region_code,
      category: form.category,
      tags: parseTags(form.tagsInput),
      body: form.body.trim(),
      extra_info: form.extra_info.trim() || null,
    }
    if (isEdit.value && editId.value) await casesApi.updateMyCase(editId.value, payload)
    else await casesApi.createCase(payload)
    // A successful request must discard its old draft even if the user already left the page.
    caseDraft.clear()
    if (disposed || auth.user?.id !== owner) return
    submitted.value = true
    if (props.embedded) {
      returnTimer = setTimeout(() => {
        if (!disposed) emit('saved', isEdit.value ? editId.value ?? undefined : undefined)
      }, 900)
      return
    }
    returnTimer = setTimeout(() => {
      if (!disposed) void router.replace({ name: 'workspace-cases' })
    }, 1400)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提交失败，请重试'
  } finally {
    submitting.value = false
  }
}

function cancel() {
  clearTimeout(returnTimer)
  if (props.embedded) {
    emit('close')
    return
  }
  if (typeof route.query.returnTo === 'string') {
    void router.replace(listReturnDestination(route.query.returnTo))
    return
  }
  const back = router.options.history.state.back
  if (
    typeof back === 'string' &&
    ['/cases', '/my/cases', '/profile', '/workspace/cases'].includes(back.split(/[?#]/)[0] || '')
  )
    router.back()
  else router.push({ name: 'workspace-cases' })
}
</script>

<template>
  <section class="case-upload page-container" :class="{ 'case-upload--embedded': embedded }">
    <button v-if="!embedded" type="button" class="case-upload__back" @click="cancel">
      ← 返回案例库
    </button>

    <h1 class="case-upload__title">{{ isEdit ? '编辑我的案例' : '上传我的案例' }}</h1>

    <!-- 游客拦截墙（契约 §0.3：上传需登录） -->
    <div v-if="!isLoggedIn" class="case-upload__wall">
      <p class="case-upload__wall-title">登录后上传案例</p>
      <p class="case-upload__wall-desc">
        上传的案例经审核通过后将进入公共案例库展出，并纳入你的个人案例库。
      </p>
      <button type="button" class="case-upload__wall-btn" @click="loginOpen = true">去登录</button>
      <AuthPromptModal
        :open="loginOpen"
        message="登录后上传案例"
        @close="loginOpen = false"
        @success="loginOpen = false"
      />
    </div>

    <div v-else-if="!auth.isQualified" class="case-upload__wall">
      <p class="case-upload__wall-title">上传案例需资质核验通过</p>
      <p class="case-upload__wall-desc">
        请提交核验申请，只有管理员可核验通过；已有案例和对话仍归您的账户所有。
      </p>
      <RouterLink class="local-primary" :to="qualificationLink">{{
        auth.user?.qualification === 'pending' ? '查看审核进度' : '提交资质核验'
      }}</RouterLink>
    </div>
    <!-- 提交成功 -->
    <template v-else>
      <div v-if="submitted" class="case-upload__success" role="status">
        <p class="case-upload__success-title">已提交审核</p>
        <p class="case-upload__success-desc">
          {{ embedded ? '案例已提交，审核通过后将进入公共案例库展出。' : '案例已提交，审核通过后将进入公共案例库展出。正在跳转个人案例管理…' }}
        </p>
      </div>

      <div v-else-if="loadingExisting" class="case-upload__loading">正在加载案例…</div>

      <form v-else class="case-upload__form" novalidate @submit.prevent="submit">
        <div class="field">
          <label class="field__label" for="f-title"
            ><span class="field__req">*</span>案例标题</label
          >
          <input
            id="f-title"
            v-model="form.title"
            class="field__input"
            type="text"
            maxlength="100"
            placeholder="例：老旧小区停车治理"
          />
          <p v-if="fieldErrors.title" class="field__error" role="alert">{{ fieldErrors.title }}</p>
        </div>

        <div class="field">
          <label class="field__label"><span class="field__req">*</span>所在地区</label>
          <CaseRegionCascader
            :province="form.province"
            :city="form.city"
            :district="form.district"
            @change="onRegion"
          />
          <p v-if="fieldErrors.region" class="field__error" role="alert">
            {{ fieldErrors.region }}
          </p>
        </div>

        <div class="field">
          <label class="field__label" for="f-category"
            ><span class="field__req">*</span>案例类型</label
          >
          <select id="f-category" v-model="form.category" class="field__input">
            <option value="" disabled>请选择案例类型</option>
            <option v-for="c in CASE_CATEGORIES" :key="c" :value="c">{{ c }}</option>
          </select>
          <p v-if="fieldErrors.category" class="field__error" role="alert">
            {{ fieldErrors.category }}
          </p>
        </div>

        <div class="field">
          <label class="field__label" for="f-body"><span class="field__req">*</span>案例内容</label>
          <div class="field__body-wrap">
            <textarea
              id="f-body"
              v-model="form.body"
              class="field__textarea"
              rows="10"
              placeholder="描述背景、做法、成效、可复用经验……"
            />
            <label class="field__doc">
              上传文档
              <input type="file" accept=".md,.txt,.doc,.docx" hidden @change="onPickDoc" />
            </label>
          </div>
          <p v-if="docHint" class="field__hint">{{ docHint }}</p>
          <p v-if="fieldErrors.body" class="field__error" role="alert">{{ fieldErrors.body }}</p>
        </div>

        <div class="field">
          <label class="field__label" for="f-tags">关键词标签</label>
          <input
            id="f-tags"
            v-model="form.tagsInput"
            class="field__input"
            type="text"
            placeholder="用逗号隔开，例如：加梯，协商，共治"
          />
          <p class="field__hint">
            解析预览：{{ parseTags(form.tagsInput).join(' / ') || '（暂无）' }}
          </p>
        </div>

        <div class="field">
          <label class="field__label" for="f-extra">其他信息</label>
          <input
            id="f-extra"
            v-model="form.extra_info"
            class="field__input"
            type="text"
            maxlength="200"
            placeholder="XXXXXX"
          />
        </div>

        <p v-if="error" class="case-upload__error" role="alert">{{ error }}</p>

        <div class="case-upload__actions">
          <button type="submit" class="case-upload__submit" :disabled="submitting">
            {{ submitting ? '提交中…' : '提交审核' }}
          </button>
          <button type="button" class="case-upload__cancel" @click="cancel">取消</button>
        </div>
      </form>
    </template>
  </section>
</template>

<style scoped>
.case-upload {
  max-width: 760px;
  padding-block: 48px 96px;
}

/* 嵌入「我的案例」右侧面板：去掉页面级留白，标题左对齐 */
.case-upload--embedded {
  max-width: none;
  padding: 0 0 24px;
}
.case-upload--embedded .case-upload__back {
  margin-bottom: 14px;
  font-size: 13px;
  color: var(--chat-muted, #7b6f6b);
}
.case-upload--embedded .case-upload__title {
  margin: 0 0 18px;
  font-size: 20px;
  text-align: left;
}

.case-upload__back {
  margin-bottom: 40px;
  padding: 8px 0;
  border: none;
  color: var(--color-ink);
  font-size: 15px;
  background: transparent;
  cursor: pointer;
}

.case-upload__back:hover {
  color: var(--color-brand);
}

.case-upload__title {
  margin: 0 0 48px;
  font-size: 34px;
  font-weight: 650;
  text-align: center;
}

.case-upload__form {
  display: grid;
  gap: 26px;
}

.field__label {
  display: block;
  margin-bottom: 10px;
  font-size: 15px;
  font-weight: 600;
}

.field__req {
  margin-right: 6px;
  color: var(--color-brand);
}

.field__input {
  width: 100%;
  padding: 13px 16px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  color: var(--color-ink);
  font-size: 15px;
  background: var(--color-surface);
  outline: none;
}

.field__input:focus,
.field__textarea:focus {
  border-color: var(--color-brand);
}

.field__body-wrap {
  position: relative;
}

.field__textarea {
  width: 100%;
  min-height: 220px;
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  color: var(--color-ink);
  font-size: 15px;
  font-family: inherit;
  line-height: 1.8;
  resize: vertical;
  outline: none;
}

.field__doc {
  position: absolute;
  bottom: 14px;
  left: 14px;
  padding: 8px 20px;
  border-radius: 999px;
  color: var(--color-ink);
  font-size: 13px;
  background: #f3f1f2;
  cursor: pointer;
}

.field__doc:hover {
  background: #e9e6e7;
}

.field__hint {
  margin: 8px 0 0;
  color: var(--color-muted);
  font-size: 13px;
}

.field__error {
  margin: 8px 0 0;
  color: var(--color-brand);
  font-size: 13px;
}

.case-upload__error {
  margin: 0;
  padding: 12px 16px;
  border-radius: 10px;
  color: var(--color-brand);
  font-size: 14px;
  background: #fdeef0;
}

.case-upload__actions {
  display: flex;
  justify-content: center;
  gap: 16px;
  padding-top: 12px;
}

.case-upload__submit {
  padding: 14px 56px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  font-size: 16px;
  font-weight: 600;
  background: var(--color-brand);
  cursor: pointer;
}

.case-upload__submit:hover:not(:disabled) {
  background: var(--color-brand-dark);
}

.case-upload__submit:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.case-upload__cancel {
  padding: 14px 44px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-ink);
  font-size: 16px;
  background: var(--color-surface);
  cursor: pointer;
}

.case-upload__cancel:hover {
  border-color: var(--color-ink);
}

.case-upload__success {
  padding: 80px 24px;
  text-align: center;
}

.case-upload__success-title {
  margin: 0 0 12px;
  font-size: 24px;
  font-weight: 700;
}

.case-upload__success-desc {
  margin: 0;
  color: var(--color-muted);
  font-size: 14px;
  line-height: 1.8;
}

.case-upload__loading {
  padding: 80px 0;
  color: var(--color-muted);
  text-align: center;
}

.case-upload__wall {
  padding: 64px 24px;
  text-align: center;
}

.case-upload__wall-title {
  margin: 0 0 10px;
  font-size: 20px;
  font-weight: 700;
}

.case-upload__wall-desc {
  margin: 0 0 24px;
  color: var(--color-muted);
  font-size: 14px;
}

.case-upload__wall-btn {
  padding: 12px 44px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  font-size: 15px;
  background: var(--color-brand);
  cursor: pointer;
}

.case-upload__wall-btn:hover {
  background: var(--color-brand-dark);
}

@media (max-width: 480px) {
  .case-upload__title {
    font-size: 26px;
  }

  .case-upload__submit,
  .case-upload__cancel {
    flex: 1;
    padding-inline: 0;
  }
}
</style>
