<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import loginQr from '../../shared/assets/figma/login-qr.png'
import mascot from '../../shared/assets/figma/offline-mascot.png'
import { useAuthStore } from '../../shared/stores/auth'
import { LocalAuthError } from '../../shared/api/localAuth'
import { safeDestination } from '../../shared/utils/navigationFlow'
import { discardPageDraft, usePageDraft } from '../../shared/utils/pageDraft'
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const nameDraft = usePageDraft('login-name', () => ({ username: '' }))
const username = toRef(nameDraft.form, 'username')
const password = ref('')
const busy = ref(false)
const error = ref('')
const phoneTab = ref(false)
const recovery = computed(() => route.path.includes('recover-'))
const loginLink = (path: string) => ({
  path,
  query: typeof route.query.redirect === 'string' ? { redirect: route.query.redirect } : {},
})
async function login() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await auth.login(username.value.trim(), password.value)
    nameDraft.clear()
    discardPageDraft('registration', 'visitor')
    await router.replace(safeDestination(route.query.redirect, '/workspace/chat'))
  } catch (reason) {
    error.value =
      reason instanceof LocalAuthError
        ? reason.message
        : '本地账户服务未启动，请启动亿心通本地官网后重试。'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <main class="local-login-page">
    <section v-if="recovery" class="local-login-card">
      <h1>{{ route.path.includes('username') ? '找回登录名' : '找回密码' }}</h1>
      <p>目前采用管理员发放账户。请联系管理员吴琪嘉查询账户名或重置密码。</p>
      <p class="local-muted">手机号及邮箱验证功能保留，后续接入后开放自助找回。</p>
      <RouterLink class="local-primary" :to="loginLink('/login')">返回账户登录</RouterLink>
    </section>
    <section v-else class="local-login-card">
      <h1>欢迎登录亿心通</h1>
      <div class="local-login-tabs">
        <button type="button" :class="{ active: !phoneTab }" @click="phoneTab = false">
          账户登录</button
        ><button type="button" :class="{ active: phoneTab }" @click="phoneTab = true">
          手机号 / 扫码登录
        </button>
      </div>
      <form v-if="!phoneTab" @submit.prevent="login">
        <label
          ><span>账户名</span
          ><input
            v-model.trim="username"
            required
            maxlength="30"
            autocomplete="username"
            placeholder="请输入账户名"
        /></label>
        <label
          ><span>密码</span
          ><input
            v-model="password"
            required
            maxlength="128"
            type="password"
            autocomplete="current-password"
            placeholder="请输入密码"
        /></label>
        <button class="local-primary" type="submit" :disabled="busy">
          {{ busy ? '正在登录…' : '登录' }}
        </button>
        <div class="local-login-links">
          <RouterLink :to="loginLink('/login/recover-username')">找回登录名</RouterLink
          ><RouterLink :to="loginLink('/login/recover-password')">忘记密码</RouterLink>
        </div>
      </form>
      <div v-else class="local-phone-preview">
        <input disabled placeholder="+86　请输入手机号" aria-label="手机号（暂未开放）" />
        <div><input disabled placeholder="请输入验证码" /><button disabled>获取验证码</button></div>
        <img :src="loginQr" alt="扫码登录界面预留，暂未开放" />
        <p>手机号验证与微信扫码登录暂未开放，请使用账户名＋密码。</p>
        <button type="button" class="local-primary" @click="phoneTab = false">使用账户登录</button>
      </div>
      <p class="local-registration">
        没有账户？<RouterLink :to="loginLink('/register')">免费注册 / 申请使用</RouterLink>
      </p>
      <p class="local-muted">本地演示数据仅保存在这台电脑。未经审核的申请不会自动开通账户。</p>
      <p class="local-platform-entry">
        <RouterLink to="/manage/login">管理员登录</RouterLink>
      </p>
    </section>
    <Teleport to="body"
      ><div v-if="error" class="local-dialog-backdrop" @click.self="error = ''">
        <section
          class="local-dialog local-login-error"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="login-error-title"
        >
          <button type="button" class="local-dialog-close" aria-label="关闭" @click="error = ''">
            ×</button
          ><img :src="mascot" alt="粉红色亿心通吉祥物" />
          <h2 id="login-error-title">{{ error }}</h2>
          <button type="button" class="local-primary" @click="error = ''">重新登录</button>
        </section>
      </div></Teleport
    >
  </main>
</template>
<style scoped>
.local-login-page {
  min-height: 760px;
  display: grid;
  place-items: center;
  padding: 80px 24px;
  background: #fff url('../../shared/assets/figma/chat-bg.png') center bottom/cover no-repeat;
}
.local-login-card {
  width: min(540px, 100%);
  padding: 48px 54px;
  border-radius: 18px;
  background: #faf9fb;
}
h1 {
  margin: 0 0 30px;
  font-family: var(--serif);
  font-size: 32px;
  text-align: center;
}
.local-login-tabs {
  display: flex;
  justify-content: space-between;
  margin-bottom: 30px;
  border-bottom: 1px solid #e8e4e6;
}
.local-login-tabs button {
  padding: 12px 0;
  border: 0;
  background: none;
  cursor: pointer;
}
.local-login-tabs .active {
  color: var(--color-brand);
  border-bottom: 2px solid var(--color-brand);
}
form {
  display: grid;
  gap: 22px;
}
label {
  display: grid;
  grid-template-columns: 60px 1fr;
  align-items: center;
  gap: 12px;
  font-size: 14px;
}
input {
  width: 100%;
  min-width: 0;
  height: 46px;
  border: 1px solid #dedade;
  border-radius: 8px;
  padding: 0 14px;
  background: #fff;
  font: inherit;
}
input:focus {
  outline: 2px solid #edd4d7;
  border-color: var(--color-brand);
}
.local-login-links {
  display: flex;
  justify-content: center;
  gap: 24px;
  font-size: 13px;
}
a {
  color: var(--color-brand);
}
.local-registration {
  margin: 28px 0 16px;
  text-align: center;
  font-size: 14px;
}
.local-phone-preview {
  display: grid;
  gap: 18px;
}
.local-phone-preview > div {
  display: flex;
}
.local-phone-preview img {
  width: 180px;
  justify-self: center;
}
.local-phone-preview p {
  color: var(--color-muted);
  font-size: 13px;
}
.local-login-error img {
  width: 220px;
  max-width: 90%;
}
.local-login-error h2 {
  font-size: 20px;
  line-height: 1.6;
}
@media (max-width: 540px) {
  .local-login-card {
    padding: 34px 22px;
  }
  h1 {
    font-size: 26px;
  }
}
</style>

<style scoped>
.local-platform-entry {
  margin: 14px 0 0;
  padding-top: 12px;
  border-top: 1px solid #f2eef0;
  text-align: center;
}
.local-platform-entry a {
  color: #8a8589;
  font-size: 12px;
  text-decoration: none;
}
.local-platform-entry a:hover {
  color: #c94f63;
}
</style>
