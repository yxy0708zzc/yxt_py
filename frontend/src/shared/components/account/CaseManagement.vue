<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { localAuthRequest, LocalAuthError } from '../../api/localAuth'
import type { CaseDetail } from '../../types/cases'
const emit = defineEmits<{ updated: [] }>()
const cases = ref<CaseDetail[]>([]), current = ref<CaseDetail | null>(null)
const reason = ref(''), error = ref(''), notice = ref(''), busy = ref(false)
let timer: ReturnType<typeof setInterval>, disposed = false, revision = 0
async function load() {
  const request = ++revision
  try {
    const result = await localAuthRequest<{ cases: CaseDetail[] }>('admin/cases')
    if (!disposed && request === revision) { cases.value = result.cases; if (!current.value) error.value = '' }
  } catch (cause) { if (!disposed && request === revision) error.value = cause instanceof Error ? cause.message : '案例列表读取失败' }
}
onMounted(() => { void load(); timer = setInterval(() => { void load() }, 15000) })
onBeforeUnmount(() => { disposed = true; revision++; clearInterval(timer) })
function open(item: CaseDetail) { current.value = item; reason.value = item.reject_reason || ''; error.value = '' }
async function review(status: 'approved' | 'rejected') {
  if (busy.value || !current.value) return
  busy.value = true; error.value = ''
  try {
    await localAuthRequest('admin/case/review', { id: current.value.id, updatedAt: current.value.updated_at, status, reason: reason.value })
    notice.value = `案例“${current.value.title}”已${status === 'approved' ? '通过审核并公开至案例库' : '驳回并通知上传者'}。`
    current.value = null; await load(); emit('updated')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '审核失败'
    if (cause instanceof LocalAuthError && cause.status === 409) {
      current.value = null
      notice.value = `${cause.message}。已刷新列表，请核对最新资料后再审核。`
      await load()
    }
  } finally { busy.value = false }
}
const labels = { pending: '待审核', approved: '已通过', rejected: '已驳回' }
</script>

<template>
  <section class="local-account-section case-manager">
    <h2>管理员 · 个人案例审核</h2>
    <p class="local-muted">资质通过后提交的文字案例会进入这里。通过后公开至案例库；驳回后上传者可查看意见并修改重提。</p>
    <p v-if="notice" class="local-success" role="status">{{ notice }}</p>
    <p v-if="error && !current" class="local-error" role="alert">{{ error }}</p>
    <button type="button" @click="load">刷新案例列表</button>
    <p v-if="!cases.length">目前没有用户上传的案例。</p>
    <article v-for="item in cases" :key="item.id" class="local-account-row" :data-case-id="item.id">
      <div><strong>{{ item.title }}</strong><p>{{ item.uploader_name }} · {{ item.category }} · {{ labels[item.status] }}</p><small>{{ new Date(item.updated_at).toLocaleString() }}</small></div>
      <button type="button" class="local-primary" @click="open(item)">{{ item.status === 'pending' ? '查看并审核' : '查看案例' }}</button>
    </article>
    <Teleport to="body">
      <div v-if="current" class="local-dialog-backdrop" @click.self="!busy && (current = null)">
        <section class="local-dialog case-review-dialog" role="dialog" aria-modal="true" aria-label="审核个人案例">
          <button type="button" class="local-dialog-close" :disabled="busy" aria-label="关闭" @click="current = null">×</button>
          <h2>{{ current.title }}</h2><p class="local-muted">上传者：{{ current.uploader_name }} · {{ current.province }} {{ current.city }} {{ current.district }}</p>
          <div class="case-review-body">{{ current.body }}</div>
          <form v-if="current.status === 'pending'" class="local-account-form" @submit.prevent="review('approved')">
            <label>驳回意见<textarea v-model.trim="reason" maxlength="500" placeholder="驳回时请说明需补充的内容" /></label>
            <p v-if="error" class="local-error" role="alert">{{ error }}</p>
            <div class="local-dialog-actions"><button type="submit" class="local-primary" :disabled="busy">通过审核</button><button type="button" :disabled="busy" @click="review('rejected')">驳回案例</button><button type="button" :disabled="busy" @click="current = null">取消</button></div>
          </form>
          <p v-else>{{ labels[current.status] }}{{ current.reject_reason ? `：${current.reject_reason}` : '' }}</p>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.case-review-dialog { width: min(760px, calc(100vw - 40px)); max-height: calc(100dvh - 48px); overflow-y: auto; }
.case-review-body { margin-block: 24px; padding: 18px; max-height: 35dvh; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: #f8f8fa; border-radius: 12px; }
</style>
