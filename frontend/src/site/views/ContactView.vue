<script setup lang="ts">
import { ref, toRef } from 'vue'
import { CircleCheck } from 'lucide-vue-next'
import { usePageDraft } from '../../shared/utils/pageDraft'
import { localAuthRequest, LocalAuthError } from '../../shared/api/localAuth'
import BusyStatus from '../../shared/components/BusyStatus.vue'
import { BUSY_MESSAGE } from '../../shared/utils/pageRecovery'
import { randomId } from '../../shared/utils/randomId'

const contactDraft = usePageDraft('contact', () => ({
  name: '',
  organization: '',
  phone: '',
  email: '',
  message: '',
  submitted: false,
  requestId: '',
  requestPayload: '',
}))
const form = contactDraft.form
const submitted = toRef(form, 'submitted')

const busy = ref(false)
const error = ref('')
async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  submitted.value = false
  const payload = JSON.stringify({ name: form.name, organization: form.organization, phone: form.phone, email: form.email, message: form.message })
  if (!form.requestId || form.requestPayload !== payload) {
    form.requestId = randomId('contact')
    form.requestPayload = payload
  }
  try {
    await localAuthRequest('contact/submit', { ...form })
    submitted.value = true
    Object.assign(form, { name: '', organization: '', phone: '', email: '', message: '', requestId: '', requestPayload: '' })
  } catch (cause) {
    error.value = cause instanceof LocalAuthError && cause.status < 500 ? cause.message : BUSY_MESSAGE
  } finally { busy.value = false }
}
</script>

<template>
  <div class="contact-page">
    <header class="contact-heading page-container">
      <p>CONTACT</p>
      <h1>联系我们</h1>
      <span>无论是商务合作还是产品咨询，欢迎留言。</span>
      <p v-if="submitted" class="contact-success" role="status">
        <CircleCheck :size="20" :stroke-width="2.2" />
        留言已收到，我们会尽快回复，您可以在下面继续输入~
      </p>
    </header>
    <section class="contact-content page-container">
      <form @submit.prevent="submit">
        <label
          ><span><b>*</b> 姓名：</span
          ><input
            v-model.trim="form.name"
            required
            maxlength="40"
            autocomplete="name"
            placeholder="请输入您的姓名"
        /></label>
        <label
          ><span><b>*</b> 单位：</span
          ><input
            v-model.trim="form.organization"
            required
            maxlength="100"
            autocomplete="organization"
            placeholder="请输入所在单位"
        /></label>
        <label
          ><span><b>*</b> 电话：</span
          ><input
            v-model.trim="form.phone"
            required
            maxlength="30"
            autocomplete="tel"
            placeholder="请输入联系电话（手机/座机）"
        /></label>
        <label
          ><span>邮箱：</span
          ><input
            v-model.trim="form.email"
            type="email"
            maxlength="100"
            autocomplete="email"
            placeholder="请输入您的联系邮箱"
        /></label>
        <label
          ><span><b>*</b> 留言：</span
          ><textarea
            v-model.trim="form.message"
            required
            maxlength="1000"
            rows="5"
            placeholder="请输入您的需求或问题"
          ></textarea>
        </label>
        <BusyStatus v-if="error === BUSY_MESSAGE" />
        <p v-else-if="error" class="local-error" role="alert">{{ error }}</p>
        <button type="submit" :disabled="busy">{{ busy ? '提交中…' : '提交留言' }}</button>
      </form>
      <aside>
        <h2>联系我们</h2>
        <p>提交留言：<br /><strong>输入左侧内容留言至后台</strong></p>
        <p>邮件联系：<br /><a href="mailto:info@renmindaxue.com">info@renmindaxue.com</a></p>
      </aside>
    </section>
  </div>
</template>

<style scoped>
.contact-page {
  padding-bottom: 95px;
  background: #fff;
}
.contact-heading {
  padding-block: 86px 60px;
  text-align: center;
}
.contact-heading p {
  margin: 0 0 10px;
  color: var(--color-brand);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.contact-heading h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: 42px;
  font-weight: 900;
}
.contact-heading span {
  display: block;
  margin-top: 13px;
  color: var(--color-muted);
  font-size: 14px;
}
.contact-success {
  display: inline-flex;
  min-height: 52px;
  align-items: center;
  gap: 10px;
  margin: 20px auto -30px !important;
  padding: 0 22px;
  border: 1px solid #9fd5b9;
  border-radius: 8px;
  color: #33966a !important;
  background: #edf8f2;
  font-size: 14px !important;
  font-weight: 600 !important;
  letter-spacing: 0 !important;
}
.contact-content {
  display: grid;
  grid-template-columns: 1.12fr 0.88fr;
  align-items: start;
  gap: 95px;
  max-width: 1020px;
}
.contact-content form {
  display: grid;
  gap: 18px;
}
.contact-content label {
  display: grid;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
}
.contact-content label b {
  color: var(--color-brand);
}
.contact-content input,
.contact-content textarea {
  width: 100%;
  border: 1px solid #d8d8dc;
  border-radius: 9px;
  padding: 13px 16px;
  outline: none;
  color: var(--color-ink);
  background: #fff;
  font: inherit;
  resize: vertical;
  transition:
    border-color 140ms ease,
    box-shadow 140ms ease;
}
.contact-content input:focus,
.contact-content textarea:focus {
  border-color: var(--color-brand);
  box-shadow: 0 0 0 3px rgba(146, 3, 3, 0.08);
}
.contact-content button {
  width: 190px;
  min-height: 54px;
  margin-top: 22px;
  border: 0;
  border-radius: 999px;
  color: #fff;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 8px 11px rgba(164, 0, 17, 0.28);
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}
.contact-content aside {
  margin-top: 30px;
  padding: 36px 40px;
  border-radius: 18px;
  background: #f7f7f9;
}
.contact-content aside h2 {
  margin: 0 0 22px;
  font-family: var(--serif);
  font-size: 20px;
}
.contact-content aside p {
  margin: 0;
  padding: 18px 0;
  border-top: 1px solid #e8e8ea;
  color: #55515a;
  font-size: 14px;
  line-height: 1.8;
}
.contact-content aside a {
  color: var(--color-ink);
  text-decoration: none;
}
@media (max-width: 760px) {
  .contact-heading {
    padding-block: 64px 42px;
  }
  .contact-heading h1 {
    font-size: 34px;
  }
  .contact-content {
    grid-template-columns: 1fr;
    gap: 30px;
  }
  .contact-content aside {
    order: -1;
    margin-top: 0;
  }
  .contact-content button {
    width: 100%;
  }
}
</style>
