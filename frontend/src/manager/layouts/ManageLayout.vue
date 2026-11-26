<script setup lang="ts">
import { onMounted } from 'vue'
import { RouterView, useRouter } from 'vue-router'
import { useManageStore } from '../stores'

const store = useManageStore()
const router = useRouter()

onMounted(async () => {
  const ok = await store.ensure()
  if (!ok) await router.replace('/manage/login')
})

async function logout() {
  await store.logout()
  await router.replace('/manage/login')
}
</script>

<template>
  <div class="manage-shell">
    <aside class="manage-side">
      <div class="manage-side__brand">亿心通 · 管理后台</div>
      <nav>
        <RouterLink to="/manage" active-class="is-active">概览</RouterLink>
      </nav>
      <div class="manage-side__foot">
        <span>{{ store.user?.username || '—' }}</span>
        <button type="button" @click="logout">退出</button>
      </div>
    </aside>
    <main class="manage-main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.manage-shell {
  min-height: 100vh;
  display: grid;
  grid-template-columns: 208px 1fr;
  background: #f5f3f4;
}
.manage-side {
  background: #241f22;
  color: #f2eef0;
  display: flex;
  flex-direction: column;
  padding: 18px 14px;
}
.manage-side__brand {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 20px;
}
 nav a {
  display: block;
  padding: 9px 12px;
  border-radius: 8px;
  color: #cfc7cb;
  text-decoration: none;
  font-size: 14px;
}
nav a.is-active,
nav a:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.manage-side__foot {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #a89fa3;
}
.manage-side__foot button {
  background: none;
  border: 1px solid #4a4347;
  color: #cfc7cb;
  border-radius: 6px;
  padding: 4px 10px;
  cursor: pointer;
  font-size: 12px;
}
.manage-main {
  padding: 24px 28px;
  overflow: auto;
}
</style>
