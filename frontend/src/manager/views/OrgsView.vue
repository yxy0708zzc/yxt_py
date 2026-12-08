<script setup lang="ts">
// 组织管理：一级组织列表 + 新建（新建时同步开通组织管理员账号）。
import { onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Building2 } from 'lucide-vue-next'
import { manageApi, type ManageOrganization } from '../api'

const loading = ref(true)
const error = ref('')
const notice = ref('')
const organizations = ref<ManageOrganization[]>([])
const form = reactive({ name: '', adminUsername: '', adminPassword: '', adminName: '' })
const creating = ref(false)

async function load() {
  loading.value = true
  error.value = ''
  try {
    organizations.value = (await manageApi.organizations()).organizations
  } catch (e) {
    error.value = e instanceof Error ? e.message : '组织列表加载失败'
  } finally {
    loading.value = false
  }
}

async function submit() {
  if (creating.value) return
  if (form.adminPassword.length < 6) {
    error.value = '初始密码至少 6 位'
    return
  }
  creating.value = true
  error.value = ''
  notice.value = ''
  try {
    const result = await manageApi.createOrganization({
      name: form.name.trim(),
      adminUsername: form.adminUsername.trim(),
      adminPassword: form.adminPassword,
      adminName: form.adminName.trim(),
    })
    notice.value = `已创建「${result.org.name}」，管理员账号：${result.admin.username}`
    form.name = ''
    form.adminUsername = ''
    form.adminPassword = ''
    form.adminName = ''
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建组织失败'
  } finally {
    creating.value = false
  }
}

function time(value: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('zh-CN')
}

onMounted(load)
</script>

<template>
  <section class="orgs">
    <header class="orgs__head">
      <div>
        <h1>组织管理</h1>
        <p>一级组织与管理员账号；部门、成员由组织管理员在组织架构里维护</p>
      </div>
      <button type="button" class="orgs__refresh" :disabled="loading" @click="load">
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </header>

    <p v-if="error" class="orgs__error" role="alert">{{ error }}</p>
    <p v-if="notice" class="orgs__ok">{{ notice }}</p>

    <article class="panel">
      <header class="panel__head">
        <h2>组织（{{ organizations.length }}）</h2>
        <p class="panel__hint">新建组织会同时创建该组织的管理员账号，建好即可登录，不需要走申请审批</p>
      </header>

      <form class="org-form" @submit.prevent="submit">
        <input v-model="form.name" type="text" maxlength="64" placeholder="组织名称" required />
        <input v-model="form.adminUsername" type="text" maxlength="64" placeholder="管理员登录名" required />
        <input
          v-model="form.adminPassword"
          type="password"
          placeholder="初始密码（至少 6 位）"
          autocomplete="new-password"
          required
        />
        <input v-model="form.adminName" type="text" maxlength="40" placeholder="管理员姓名（可选）" />
        <button type="submit" :disabled="creating">{{ creating ? '创建中…' : '创建组织' }}</button>
      </form>

      <ul v-if="organizations.length" class="org-list">
        <li v-for="org in organizations" :key="org.id">
          <div class="org-list__main">
            <span class="org-list__mark">{{ org.name.slice(0, 1) }}</span>
            <div>
              <strong>{{ org.name }}</strong>
              <span>管理员 {{ org.adminUsername || '—' }} · 建于 {{ time(org.createdAt) }}</span>
            </div>
          </div>
          <div class="org-list__meta">
            <span>{{ org.accounts ?? org.members }} 个账号</span>
            <span>{{ org.units }} 个部门</span>
            <RouterLink :to="`/manage/accounts?org=${org.id}`">查看账号</RouterLink>
          </div>
        </li>
      </ul>
      <div v-else class="org-empty">
        <Building2 :size="22" />
        <strong>还没有组织</strong>
        <span>用上面的表单创建第一个组织，系统会同步开通其管理员账号</span>
      </div>
    </article>
  </section>
</template>

<style scoped>
.orgs__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.orgs__head h1 {
  margin: 0;
  font-size: 22px;
}
.orgs__head p {
  margin: 4px 0 0;
  color: #8a8589;
  font-size: 13px;
}
.orgs__refresh {
  padding: 7px 16px;
  border: 1px solid #e2dadd;
  border-radius: 8px;
  background: #fff;
  color: #4a4448;
  font-size: 13px;
  cursor: pointer;
}
.orgs__error {
  margin: 0 0 12px;
  color: #c94f63;
  font-size: 13px;
}
.orgs__ok {
  margin: 0 0 12px;
  color: #2f8f5b;
  font-size: 13px;
}
.panel {
  padding: 16px 18px 18px;
  border-radius: 12px;
  background: #fff;
}
.panel__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.panel__head h2 {
  margin: 0;
  font-size: 15px;
}
.panel__hint {
  margin: 0;
  color: #8a8589;
  font-size: 12px;
}
.org-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
  margin-bottom: 14px;
}
.org-form input {
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid #e6dfe2;
  border-radius: 8px;
  font-size: 13px;
}
.org-form button {
  padding: 8px 14px;
  border: 0;
  border-radius: 8px;
  background: #2c2530;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.org-form button:disabled {
  opacity: 0.6;
  cursor: default;
}
.org-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.org-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 2px;
  border-top: 1px solid #f4eff1;
  flex-wrap: wrap;
}
.org-list__main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.org-list__mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: #fbeff1;
  color: #8a3b48;
  font-size: 15px;
  font-weight: 600;
}
.org-list__main div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.org-list__main strong {
  font-size: 14px;
}
.org-list__main span {
  color: #8a8589;
  font-size: 12px;
}
.org-list__meta {
  display: flex;
  align-items: center;
  gap: 14px;
  color: #7d757a;
  font-size: 12px;
}
.org-list__meta a {
  color: #8a3b48;
  text-decoration: none;
}
.org-list__meta a:hover {
  text-decoration: underline;
}
.org-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 48px 20px;
  color: #b3aaaf;
  text-align: center;
}
.org-empty strong {
  margin-top: 4px;
  color: #5d565a;
  font-size: 14px;
}
.org-empty span {
  font-size: 12px;
}
</style>
