<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useManageStore } from '../stores'

const router = useRouter()
const store = useManageStore()
const username = ref('')
const password = ref('')
const error = ref('')
const submitting = ref(false)

// 管理员会话（yxt_platform，8 小时）仍然有效时直接进后台，不用重复输密码
onMounted(async () => {
  if (await store.ensure()) await router.replace('/manage')
})

async function submit() {
  if (submitting.value) return
  error.value = ''
  submitting.value = true
  try {
    await store.login(username.value.trim(), password.value)
    await router.replace('/manage')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '登录失败，请重试'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="manage-login">
    <section class="manage-login__card">
      <h1>管理后台</h1>
      <p class="manage-login__hint">平台管理员专用入口，不是普通用户账号。</p>
      <form @submit.prevent="submit">
        <label>
          <span>管理员账号</span>
          <input v-model="username" autocomplete="username" placeholder="管理员账号" />
        </label>
        <label>
          <span>密码</span>
          <input
            v-model="password"
            type="password"
            autocomplete="current-password"
            placeholder="密码"
          />
        </label>
        <p v-if="error" class="manage-login__error" role="alert">{{ error }}</p>
        <button type="submit" :disabled="submitting">
          {{ submitting ? '登录中…' : '登录' }}
        </button>
      </form>
      <RouterLink class="manage-login__back" to="/login">← 返回普通用户登录</RouterLink>
    </section>
  </div>
</template>

<style scoped>
.manage-login {
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: #f5f3f4;
  padding: 24px;
}
.manage-login__card {
  width: min(380px, 100%);
  background: #fff;
  border-radius: 16px;
  padding: 28px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
}
.manage-login__card h1 {
  margin: 0 0 6px;
  font-size: 22px;
}
.manage-login__hint {
  margin: 0 0 18px;
  color: #8a8589;
  font-size: 13px;
}
label {
  display: block;
  margin-bottom: 14px;
  font-size: 13px;
  color: #5c575b;
}
label span {
  display: block;
  margin-bottom: 6px;
}
input {
  width: 100%;
  height: 40px;
  border: 1px solid #e4dfe1;
  border-radius: 10px;
  padding: 0 12px;
  font-size: 14px;
}
input:focus {
  outline: none;
  border-color: #c94f63;
}
button {
  width: 100%;
  height: 42px;
  margin-top: 6px;
  border: none;
  border-radius: 10px;
  background: #c94f63;
  color: #fff;
  font-size: 15px;
  cursor: pointer;
}
button:disabled {
  opacity: 0.6;
  cursor: default;
}
.manage-login__error {
  margin: 0 0 10px;
  color: #c94f63;
  font-size: 13px;
}
.manage-login__back {
  display: block;
  margin-top: 16px;
  color: #8a8589;
  font-size: 13px;
  text-decoration: none;
}
</style>
