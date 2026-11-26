<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { localAuthRequest } from '../../api/localAuth'
import { useAuthStore } from '../../stores/auth'
const oldPassword = ref(''),
  newPassword = ref(''),
  confirm = ref(''),
  error = ref(''),
  busy = ref(false),
  done = ref(false)
const auth = useAuthStore()
const router = useRouter()
async function change() {
  if (busy.value) return
  error.value = ''
  if (newPassword.value !== confirm.value) {
    error.value = '两次输入的新密码不一致'
    return
  }
  busy.value = true
  try {
    await localAuthRequest('password', {
      oldPassword: oldPassword.value,
      newPassword: newPassword.value,
    })
    oldPassword.value = ''
    newPassword.value = ''
    confirm.value = ''
    done.value = true
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '修改失败'
  } finally {
    busy.value = false
  }
}
async function finish() {
  await auth.logout()
  await router.replace('/login')
}
</script>
<template>
  <section class="local-account-section">
    <form @submit.prevent="change" class="local-account-form">
      <label
        >原密码<input
          v-model="oldPassword"
          type="password"
          required
          maxlength="128"
          autocomplete="current-password"
      /></label>
      <label
        >新密码<input
          v-model="newPassword"
          type="password"
          required
          minlength="6"
          maxlength="128"
          autocomplete="new-password"
      /></label>
      <label
        >确认新密码<input
          v-model="confirm"
          type="password"
          required
          minlength="6"
          maxlength="128"
          autocomplete="new-password"
      /></label>
      <p v-if="error" role="alert" class="local-error">{{ error }}</p>
      <button class="local-primary" type="submit" :disabled="busy">
        {{ busy ? '保存中…' : '修改密码' }}
      </button>
    </form>
    <Teleport to="body"
      ><div v-if="done" class="local-dialog-backdrop">
        <section class="local-dialog" role="dialog" aria-modal="true">
          <h2>密码修改成功</h2>
          <p>请使用新密码重新登录。</p>
          <button class="local-primary" type="button" @click="finish">重新登录</button>
        </section>
      </div></Teleport
    >
  </section>
</template>
