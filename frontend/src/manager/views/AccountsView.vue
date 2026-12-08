<script setup lang="ts">
// 账号管理：组织用可搜索下拉切换，人员用可搜索下拉定位，右侧显示所选账号详情。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { manageApi, type ManageOrganization, type ManageUser } from '../api'

const route = useRoute()
const router = useRouter()

const loading = ref(true)
const error = ref('')
const notice = ref('')
const busyId = ref('')

const organizations = ref<ManageOrganization[]>([])
const totalUsers = ref(0)
const users = ref<ManageUser[]>([])
const statusFilter = ref<'all' | 'enabled' | 'disabled'>('all')
const orgScope = ref(String(route.query.org || ''))
const selectedId = ref('')

const orgOpen = ref(false)
const orgQuery = ref('')
const personQuery = ref('')
const personOpen = ref(false)
const passwordDraft = ref('')
const passwordEditing = ref(false)

const QUALIFICATION_LABEL: Record<string, string> = {
  unverified: '未核验',
  pending: '审核中',
  approved: '已认证',
  rejected: '未通过',
}

const activeOrg = computed(() => organizations.value.find((org) => org.id === orgScope.value) || null)

const filteredOrgs = computed(() => {
  const keyword = orgQuery.value.trim()
  const lists = organizations.value.map((org) => ({
    id: org.id,
    name: org.name,
    count: org.accounts ?? org.members,
  }))
  if (!keyword) return lists
  return lists.filter((org) => org.name.includes(keyword))
})

const matchedUsers = computed(() => {
  const keyword = personQuery.value.trim().toLowerCase()
  if (!keyword) return users.value
  return users.value.filter((item) => item.username.toLowerCase().includes(keyword))
})

const selected = computed(() => users.value.find((item) => item.id === selectedId.value) || null)

async function loadUsers() {
  try {
    users.value = (
      await manageApi.users({
        status: statusFilter.value,
        orgId: orgScope.value || undefined,
      })
    ).users
    if (selectedId.value && !users.value.some((item) => item.id === selectedId.value)) {
      selectedId.value = ''
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '账号列表加载失败'
  }
}

async function loadOrganizations() {
  try {
    const [orgs, overview] = await Promise.all([manageApi.organizations(), manageApi.overview()])
    organizations.value = orgs.organizations
    totalUsers.value = overview.counts.users
  } catch (e) {
    error.value = e instanceof Error ? e.message : '组织列表加载失败'
  }
}

async function loadAll() {
  loading.value = true
  error.value = ''
  await Promise.all([loadUsers(), loadOrganizations()])
  loading.value = false
}

function selectOrg(id: string) {
  orgOpen.value = false
  orgQuery.value = ''
  if (orgScope.value === id) return
  orgScope.value = id
  selectedId.value = ''
  personQuery.value = ''
  void router.replace({ query: { ...route.query, org: id || undefined } })
  void loadUsers()
}

function selectPerson(item: ManageUser) {
  selectedId.value = item.id
  personQuery.value = item.username
  personOpen.value = false
  passwordEditing.value = false
  passwordDraft.value = ''
}

function onPersonInput() {
  personOpen.value = true
  if (selectedId.value && matchedUsers.value.length && !matchedUsers.value.some((item) => item.id === selectedId.value)) {
    selectedId.value = ''
  }
}

async function toggleUser(item: ManageUser) {
  if (busyId.value) return
  busyId.value = item.id
  notice.value = ''
  error.value = ''
  try {
    const next = !item.isEnabled
    await manageApi.setUserEnabled(item.id, next)
    item.isEnabled = next
    notice.value = next ? `已启用 ${item.username}` : `已停用 ${item.username}（会话已失效）`
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败'
  } finally {
    busyId.value = ''
  }
}

async function resetPassword(item: ManageUser) {
  if (busyId.value) return
  const password = passwordDraft.value.trim()
  if (password.length < 6) {
    error.value = '新密码至少 6 位'
    return
  }
  busyId.value = item.id
  error.value = ''
  notice.value = ''
  try {
    await manageApi.resetUserPassword(item.id, password)
    passwordDraft.value = ''
    passwordEditing.value = false
    notice.value = `已重置 ${item.username} 的密码（其已登录会话全部失效）`
  } catch (e) {
    error.value = e instanceof Error ? e.message : '重置密码失败'
  } finally {
    busyId.value = ''
  }
}

function time(value: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

function closeDropdowns(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  if (!target?.closest('.picker')) {
    orgOpen.value = false
    personOpen.value = false
  }
}

watch(statusFilter, () => void loadUsers())
onMounted(async () => {
  document.addEventListener('click', closeDropdowns)
  await loadAll()
})
onBeforeUnmount(() => document.removeEventListener('click', closeDropdowns))
</script>

<template>
  <section class="accounts">
    <header class="accounts__head">
      <div>
        <h1>账号管理</h1>
        <p>先选组织，再按姓名（或登录名）查人；选中后可直接启停账号或重置密码</p>
      </div>
      <button type="button" class="accounts__refresh" :disabled="loading" @click="loadAll">
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </header>

    <p v-if="error" class="accounts__error" role="alert">{{ error }}</p>
    <p v-if="notice" class="accounts__ok">{{ notice }}</p>

    <div class="toolbar">
      <div class="picker picker--org">
        <span class="picker__label">组织</span>
        <button type="button" class="picker__field" @click="orgOpen = !orgOpen">
          <span>{{ activeOrg?.name || '全部组织' }}</span>
          <i>{{ activeOrg ? (activeOrg.accounts ?? activeOrg.members) : totalUsers }} 个账号</i>
          <b class="picker__caret" :class="{ 'is-open': orgOpen }" />
        </button>
        <div v-if="orgOpen" class="picker__panel">
          <input v-model="orgQuery" type="search" placeholder="搜索组织名称" class="picker__search" />
          <ul>
            <li>
              <button type="button" :class="{ 'is-active': !orgScope }" @click="selectOrg('')">
                <span>全部组织</span>
                <em>{{ totalUsers }}</em>
              </button>
            </li>
            <li v-for="org in filteredOrgs" :key="org.id">
              <button
                type="button"
                :class="{ 'is-active': orgScope === org.id }"
                @click="selectOrg(org.id)"
              >
                <span>{{ org.name }}</span>
                <em>{{ org.count }}</em>
              </button>
            </li>
            <li v-if="!filteredOrgs.length" class="picker__none">没有匹配的组织</li>
          </ul>
        </div>
      </div>

      <div class="picker picker--person">
        <span class="picker__label">人员</span>
        <input
          v-model="personQuery"
          class="picker__field picker__field--input"
          type="search"
          :placeholder="`在${activeOrg?.name || '全部组织'}中搜索姓名或登录名`"
          @focus="personOpen = true"
          @input="onPersonInput"
        />
        <div v-if="personOpen" class="picker__panel">
          <ul>
            <li v-for="item in matchedUsers.slice(0, 8)" :key="item.id">
              <button
                type="button"
                :class="{ 'is-active': selectedId === item.id }"
                @click="selectPerson(item)"
              >
                <span>{{ item.username }}</span>
                <em>{{ item.communityName || item.orgName || '—' }}</em>
              </button>
            </li>
            <li v-if="!matchedUsers.length" class="picker__none">没有匹配的人员</li>
          </ul>
        </div>
      </div>

      <div class="toolbar__tail">
        <select v-model="statusFilter" aria-label="账号状态">
          <option value="all">全部状态</option>
          <option value="enabled">已启用</option>
          <option value="disabled">已停用</option>
        </select>
      </div>
    </div>

    <div class="accounts__body">
      <article class="panel list">
        <header class="panel__head">
          <h2>{{ activeOrg ? `${activeOrg.name} 的账号` : '全部账号' }}（{{ users.length }}）</h2>
          <p class="panel__hint">点击某行查看详情</p>
        </header>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>登录名</th>
                <th v-if="!activeOrg">组织</th>
                <th>社区</th>
                <th>资质</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in users"
                :key="item.id"
                :class="{ 'is-selected': selectedId === item.id }"
                tabindex="0"
                @click="selectPerson(item)"
                @keyup.enter="selectPerson(item)"
              >
                <td>
                  <strong>{{ item.username }}</strong>
                  <small v-if="item.isSuperAdmin">超管</small>
                </td>
                <td v-if="!activeOrg">{{ item.orgName || '—' }}</td>
                <td>{{ item.communityName || '—' }}</td>
                <td>
                  <span class="qual" :class="`qual--${item.qualification}`">
                    {{ QUALIFICATION_LABEL[item.qualification] || item.qualification }}
                  </span>
                </td>
                <td>
                  <span class="dot" :class="item.isEnabled ? 'dot--on' : 'dot--off'">
                    {{ item.isEnabled ? '启用' : '停用' }}
                  </span>
                </td>
              </tr>
              <tr v-if="!users.length">
                <td colspan="5" class="empty">没有匹配的账号</td>
              </tr>
            </tbody>
          </table>
        </div>
      </article>

      <aside class="panel detail">
        <template v-if="selected">
          <header class="detail__head">
            <span class="detail__avatar">{{ selected.username.slice(0, 1) }}</span>
            <div>
              <h2>{{ selected.username }}</h2>
              <p>{{ selected.orgName || '未归属组织' }}</p>
            </div>
            <span class="dot" :class="selected.isEnabled ? 'dot--on' : 'dot--off'">
              {{ selected.isEnabled ? '启用' : '停用' }}
            </span>
          </header>

          <dl class="detail__fields">
            <div>
              <dt>社区</dt>
              <dd>{{ selected.communityName || '未选择社区' }}</dd>
            </div>
            <div>
              <dt>资质</dt>
              <dd>{{ QUALIFICATION_LABEL[selected.qualification] || selected.qualification }}</dd>
            </div>
            <div>
              <dt>角色</dt>
              <dd>{{ selected.isSuperAdmin ? '超级管理员' : selected.role }}</dd>
            </div>
            <div>
              <dt>创建时间</dt>
              <dd>{{ time(selected.createdAt) }}</dd>
            </div>
          </dl>

          <div class="detail__actions">
            <button
              type="button"
              class="is-primary"
              :disabled="busyId === selected.id"
              @click="toggleUser(selected)"
            >
              {{ selected.isEnabled ? '停用账号' : '启用账号' }}
            </button>
            <button
              v-if="!passwordEditing"
              type="button"
              @click="passwordEditing = true"
            >
              重置密码
            </button>
          </div>

          <form v-if="passwordEditing" class="detail__password" @submit.prevent="resetPassword(selected)">
            <input
              v-model="passwordDraft"
              type="password"
              placeholder="新密码（至少 6 位）"
              autocomplete="new-password"
            />
            <button type="submit" :disabled="busyId === selected.id">确认重置</button>
            <button type="button" class="is-ghost" @click="passwordEditing = false">取消</button>
          </form>
          <p class="detail__note">停用或重置密码会立即清除该账号所有已登录会话。</p>
        </template>
        <div v-else class="detail__empty">
          <strong>还没有选择账号</strong>
          <span>用上面的「人员」下拉搜索，或点击左侧列表中的一行</span>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.accounts__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.accounts__head h1 {
  margin: 0;
  font-size: 22px;
}
.accounts__head p {
  margin: 4px 0 0;
  color: #8a8589;
  font-size: 13px;
}
.accounts__refresh {
  padding: 7px 16px;
  border: 1px solid #e2dadd;
  border-radius: 8px;
  background: #fff;
  color: #4a4448;
  font-size: 13px;
  cursor: pointer;
}
.accounts__error {
  margin: 0 0 12px;
  color: #c94f63;
  font-size: 13px;
}
.accounts__ok {
  margin: 0 0 12px;
  color: #2f8f5b;
  font-size: 13px;
}
.toolbar {
  display: flex;
  align-items: flex-end;
  gap: 14px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}
.picker {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.picker--org {
  width: 240px;
}
.picker--person {
  width: 320px;
}
.picker__label {
  color: #8a8589;
  font-size: 12px;
}
.picker__field {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 12px;
  border: 1px solid #e6dfe2;
  border-radius: 9px;
  background: #fff;
  color: #2c2530;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.picker__field span {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.picker__field i {
  color: #a2948f;
  font-size: 11.5px;
  font-style: normal;
  white-space: nowrap;
}
.picker__field--input {
  cursor: text;
}
.picker__caret {
  width: 0;
  height: 0;
  border-left: 4px solid transparent;
  border-right: 4px solid transparent;
  border-top: 5px solid #a2948f;
  transition: transform 0.15s ease;
}
.picker__caret.is-open {
  transform: rotate(180deg);
}
.picker__panel {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 20;
  width: 100%;
  min-width: 220px;
  padding: 6px;
  border: 1px solid #ece5e8;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 10px 26px rgba(44, 37, 48, 0.14);
}
.picker__search {
  width: 100%;
  margin-bottom: 4px;
  padding: 6px 9px;
  border: 1px solid #e6dfe2;
  border-radius: 7px;
  font-size: 12.5px;
}
.picker__panel ul {
  max-height: 260px;
  margin: 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}
.picker__panel button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: #3d363a;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.picker__panel button em {
  color: #a2948f;
  font-size: 11.5px;
  font-style: normal;
}
.picker__panel button:hover {
  background: #f7f3f4;
}
.picker__panel button.is-active {
  background: #fbeff1;
  color: #8a3b48;
}
.picker__none {
  padding: 10px 9px;
  color: #a89fa3;
  font-size: 12px;
}
.toolbar__tail {
  margin-left: auto;
}
.toolbar__tail select {
  padding: 8px 10px;
  border: 1px solid #e6dfe2;
  border-radius: 9px;
  background: #fff;
  color: #4a4448;
  font-size: 13px;
}
.accounts__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 14px;
  align-items: start;
}
@media (max-width: 1180px) {
  .accounts__body {
    grid-template-columns: minmax(0, 1fr);
  }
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
  margin-bottom: 10px;
}
.panel__head h2 {
  margin: 0;
  font-size: 15px;
}
.panel__hint {
  margin: 0;
  color: #a2948f;
  font-size: 12px;
}
.table-wrap {
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
th {
  padding: 8px 10px;
  border-bottom: 1px solid #efe9ec;
  color: #8a8589;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}
td {
  padding: 10px;
  border-bottom: 1px solid #f4eff1;
  vertical-align: middle;
}
tbody tr {
  cursor: pointer;
}
tbody tr:hover td {
  background: #fbf8f9;
}
tbody tr.is-selected td {
  background: #fbeff1;
}
td strong {
  font-size: 13px;
}
td small {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #fbeff1;
  color: #8a3b48;
  font-size: 10px;
}
.qual {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f4f1f2;
  color: #7d757a;
  font-size: 11px;
}
.qual--approved {
  background: #e9f7ee;
  color: #2f8f5b;
}
.qual--pending {
  background: #fff4e5;
  color: #a86611;
}
.qual--rejected {
  background: #fdecef;
  color: #b5333f;
}
.dot {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
}
.dot--on {
  background: #e9f7ee;
  color: #2f8f5b;
}
.dot--off {
  background: #fdecef;
  color: #b5333f;
}
.empty {
  padding: 24px 0;
  color: #8a8589;
  text-align: center;
  cursor: default;
}
.detail {
  position: sticky;
  top: 18px;
}
.detail__head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid #f4eff1;
}
.detail__avatar {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: #fbeff1;
  color: #8a3b48;
  font-size: 16px;
  font-weight: 600;
}
.detail__head div {
  flex: 1;
  min-width: 0;
}
.detail__head h2 {
  margin: 0;
  font-size: 15px;
}
.detail__head p {
  margin: 2px 0 0;
  color: #8a8589;
  font-size: 12px;
}
.detail__fields {
  margin: 12px 0 0;
}
.detail__fields div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px dashed #f2ecee;
  font-size: 13px;
}
.detail__fields dt {
  color: #8a8589;
}
.detail__fields dd {
  margin: 0;
  color: #3d363a;
  text-align: right;
}
.detail__actions {
  display: flex;
  gap: 8px;
  margin-top: 14px;
}
.detail__actions button {
  flex: 1;
  padding: 9px 12px;
  border: 1px solid #e2dadd;
  border-radius: 8px;
  background: #fff;
  color: #4a4448;
  font-size: 13px;
  cursor: pointer;
}
.detail__actions button.is-primary {
  border-color: #8a1d26;
  background: #8a1d26;
  color: #fff;
}
.detail__password {
  display: flex;
  gap: 6px;
  margin-top: 10px;
}
.detail__password input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid #e6dfe2;
  border-radius: 8px;
  font-size: 12.5px;
}
.detail__password button {
  padding: 8px 12px;
  border: 0;
  border-radius: 8px;
  background: #2c2530;
  color: #fff;
  font-size: 12.5px;
  cursor: pointer;
}
.detail__password button.is-ghost {
  border: 1px solid #e2dadd;
  background: #fff;
  color: #7d757a;
}
.detail__note {
  margin: 12px 0 0;
  color: #a2948f;
  font-size: 11.5px;
  line-height: 1.7;
}
.detail__empty {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 40px 12px;
  color: #b3aaaf;
  font-size: 12px;
  text-align: center;
}
.detail__empty strong {
  color: #5d565a;
  font-size: 14px;
}
</style>
