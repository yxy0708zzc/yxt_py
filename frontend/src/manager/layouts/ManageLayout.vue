<script setup lang="ts">
import { onMounted } from 'vue'
import { RouterLink, RouterView, useRouter } from 'vue-router'
import { Building2, ClipboardCheck, LayoutDashboard, Puzzle, UsersRound } from 'lucide-vue-next'
import { useManageStore } from '../stores'

const store = useManageStore()
const router = useRouter()

const navigation = [
  { to: '/manage', label: '概览', icon: LayoutDashboard, exact: true },
  { to: '/manage/reviews', label: '审核中心', icon: ClipboardCheck, exact: false },
  { to: '/manage/accounts', label: '账号管理', icon: UsersRound, exact: false },
  { to: '/manage/orgs', label: '组织管理', icon: Building2, exact: false },
  { to: '/manage/plugins', label: '插件市场', icon: Puzzle, exact: false },
]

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
      <div class="manage-side__brand">
        <span class="manage-side__mark">亿</span>
        <div>
          <strong>亿心通</strong>
          <small>管理后台</small>
        </div>
      </div>

      <nav class="manage-nav" aria-label="后台导航">
        <RouterLink
          v-for="item in navigation"
          :key="item.to"
          :to="item.to"
          class="manage-nav__item"
          :class="{ 'is-active': item.exact ? $route.path === item.to : $route.path.startsWith(item.to) }"
        >
          <component :is="item.icon" :size="16" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>

      <div class="manage-side__foot">
        <div>
          <small>当前管理员</small>
          <span>{{ store.user?.username || '—' }}</span>
        </div>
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
  grid-template-columns: 220px 1fr;
  background: #f5f3f4;
}
.manage-side {
  display: flex;
  flex-direction: column;
  padding: 20px 14px;
  background: #241f22;
  color: #f2eef0;
}
.manage-side__brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 8px 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.manage-side__mark {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: #8a1d26;
  font-size: 15px;
  font-weight: 700;
}
.manage-side__brand div {
  display: flex;
  flex-direction: column;
  line-height: 1.25;
}
.manage-side__brand strong {
  font-size: 14px;
}
.manage-side__brand small {
  color: #a89fa3;
  font-size: 11px;
}
.manage-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 16px;
}
.manage-nav__item {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 12px;
  border-radius: 9px;
  color: #cfc7cb;
  font-size: 13.5px;
  text-decoration: none;
  transition: background 0.15s ease, color 0.15s ease;
}
.manage-nav__item:hover {
  background: rgba(255, 255, 255, 0.07);
  color: #fff;
}
.manage-nav__item.is-active {
  background: #8a1d26;
  color: #fff;
}
.manage-side__foot {
  margin-top: auto;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 8px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.manage-side__foot div {
  display: flex;
  flex-direction: column;
  line-height: 1.3;
}
.manage-side__foot small {
  color: #8f868a;
  font-size: 10px;
}
.manage-side__foot span {
  font-size: 12.5px;
}
.manage-side__foot button {
  padding: 5px 11px;
  border: 1px solid #4a4347;
  border-radius: 6px;
  background: none;
  color: #cfc7cb;
  font-size: 12px;
  cursor: pointer;
}
.manage-side__foot button:hover {
  border-color: #8a1d26;
  color: #fff;
}
.manage-main {
  min-width: 0;
  padding: 26px 30px 48px;
  overflow: auto;
}
@media (max-width: 820px) {
  .manage-shell {
    grid-template-columns: 1fr;
  }
  .manage-side {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 12px;
  }
  .manage-side__brand {
    border-bottom: 0;
    padding: 0;
  }
  .manage-nav {
    flex-direction: row;
    margin: 0;
  }
  .manage-side__foot {
    margin-left: auto;
    margin-top: 0;
    border-top: 0;
    padding: 0;
  }
  .manage-main {
    padding: 18px 16px 40px;
  }
}
</style>
