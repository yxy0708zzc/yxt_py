<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
defineProps<{ open: boolean; message?: string }>()
const emit = defineEmits<{ close: []; success: [] }>()
const router = useRouter()
const route = useRoute()
function login() {
  emit('close')
  void router.push({ path: '/login', query: { redirect: route.fullPath } })
}
</script>
<template>
  <Teleport to="body"
    ><div v-if="open" class="local-dialog-backdrop">
      <section class="local-dialog" role="dialog" aria-modal="true" aria-label="请先登录">
        <h2>{{ message || '请先登录' }}</h2>
        <p>请输入管理员发放的账户名和密码。</p>
        <button type="button" class="local-primary" @click="login">前往登录</button
        ><button type="button" @click="emit('close')">取消</button>
      </section>
    </div></Teleport
  >
</template>
