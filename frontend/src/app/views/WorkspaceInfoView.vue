<script setup lang="ts">
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  KeyRound,
  LogIn,
  ShieldCheck,
  UserRound,
} from 'lucide-vue-next'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PasswordSettings from '../../shared/components/account/PasswordSettings.vue'
import { localAuthRequest } from '../../shared/api/localAuth'
import { appPath } from '../../shared/utils/appPath'
import { useAuthStore } from '../../shared/stores/auth'
import { readProfileDetails, saveProfileDetails, loadProfileDetails, COMMUNITY_FIELD_LABELS, type ProfileDetails } from '../../shared/utils/profileData'
import { discardPageDraft, usePageDraft } from '../../shared/utils/pageDraft'
import { qualificationDestination } from '../../shared/utils/navigationFlow'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const loginTarget = computed(() => ({ path: '/login', query: { redirect: route.fullPath } }))
const accountName = computed(() => auth.user?.username || '未登录')

const reviewState = computed(() =>
  auth.user?.qualification === 'unverified'
    ? 'profile-required'
    : auth.user?.qualification || 'profile-required',
)
const reviewLabel = computed(() => {
  if (reviewState.value === 'pending') return '审核中'
  if (reviewState.value === 'rejected') return '未通过'
  if (reviewState.value === 'profile-required') return '待提交'
  return '已认证'
})
const qualificationLink = computed(() => qualificationDestination(auth.user))
const qualificationText = computed(() =>
  reviewState.value === 'pending' ? '查看审核' : reviewState.value === 'approved' ? '查看认证' : '资质认证',
)

const section = ref<'documents' | 'profile' | 'password'>(
  route.query.tab === 'password'
    ? 'password'
    : route.query.tab === 'documents'
      ? 'documents'
      : 'profile',
)

// 旧链接 ?tab=cases 已迁到工作区「我的案例」
function redirectLegacyCases(tab: unknown) {
  if (tab !== 'cases') return false
  void router.replace('/workspace/cases')
  return true
}

// 我的文档：文档属于某一次对话，按「对话 → 文档」二级目录展示
interface DocItem {
  id: string
  filename: string
  ext?: string
  size: number
  createdAt?: string
  conversationId?: string
}
interface DocGroup {
  id: string
  title: string
  documents: DocItem[]
}
const documentLoading = ref(false)
const documentGroups = ref<DocGroup[]>([])
const collapsedDocGroups = ref<string[]>([])

function documentUrl(id: string) {
  return appPath(`/api/v1/documents/${id}`)
}
function documentSize(size: number) {
  if (!size) return '—'
  return size >= 1024 * 1024
    ? `${(size / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(size / 1024))} KB`
}
function documentTime(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN')
}
function toggleDocGroup(id: string) {
  collapsedDocGroups.value = collapsedDocGroups.value.includes(id)
    ? collapsedDocGroups.value.filter((item) => item !== id)
    : [...collapsedDocGroups.value, id]
}
async function loadDocuments() {
  if (!auth.isLoggedIn || documentLoading.value) return
  documentLoading.value = true
  try {
    const response = await fetch(appPath('/api/v1/documents'), { credentials: 'same-origin' })
    if (!response.ok) throw new Error('LOAD_FAILED')
    const data = (await response.json()) as {
      documents?: DocItem[]
      conversations?: { id: string; title: string }[]
    }
    const list = Array.isArray(data.documents) ? data.documents : []
    const titles = new Map(
      (Array.isArray(data.conversations) ? data.conversations : []).map((item) => [
        item.id,
        item.title,
      ]),
    )
    const groups = new Map<string, DocGroup>()
    for (const document of list) {
      const id = document.conversationId || 'unknown'
      let group = groups.get(id)
      if (!group) {
        group = { id, title: titles.get(id) || '历史对话', documents: [] }
        groups.set(id, group)
      }
      group.documents.push(document)
    }
    documentGroups.value = [...groups.values()]
  } catch {
    documentGroups.value = []
  } finally {
    documentLoading.value = false
  }
}
function openSection(next: 'documents' | 'profile' | 'password') {
  section.value = next
  if (next === 'documents') void loadDocuments()
}
// 同一路由内只改 ?tab= 不会重建组件，必须监听 query 才能切换面板
watch(
  () => route.query.tab,
  (tab) => {
    if (redirectLegacyCases(tab)) return
    const next =
      tab === 'password'
        ? 'password'
        : tab === 'documents'
          ? 'documents'
          : 'profile'
    if (next !== section.value) openSection(next)
  },
)

const profile = reactive<ProfileDetails>(readProfileDetails())
const profileDraft = usePageDraft('profile', () => ({
  ...profile,
  community: { ...profile.community },
}))
const communityFields = COMMUNITY_FIELD_LABELS
const filledCommunity = computed(
  () =>
    communityFields.filter((item) =>
      String((editDraft.community as Record<string, string>)?.[item.key] ?? '').trim(),
    ).length,
)
const editDraft = profileDraft.form
// 旧草稿里可能没有社区档案字段，补一份空结构避免模板报错
if (!editDraft.community) editDraft.community = { ...profile.community }
const saving = ref(false)
const saved = ref(false)
const profileError = ref('')

const fields = [
  { key: 'name', label: '姓名', type: 'text', placeholder: '真实姓名' },
  { key: 'phone', label: '电话', type: 'text', placeholder: '联系手机号' },
  { key: 'email', label: '邮箱', type: 'email', placeholder: 'name@example.com' },
  { key: 'role', label: '角色', type: 'text', placeholder: '岗位或职务' },
  { key: 'region', label: '所在地区', type: 'text', placeholder: '省 / 市 / 区' },
  { key: 'dataLevel', label: '数据分级', type: 'text', placeholder: '如：内部 / 公开' },
] as const

// 所属机构与职位来自组织架构，只读展示
const orgInfo = ref<{ orgName: string; title: string }>({ orgName: '', title: '' })

interface OrgTreeLite {
  org: { name: string } | null
  members: { userId: string; title: string }[]
}

onMounted(async () => {
  if (redirectLegacyCases(route.query.tab)) return
  if (!auth.isLoggedIn) return
  if (section.value === 'documents') void loadDocuments()
  // 先用本地镜像渲染，再用后端已保存的真实资料校正；只补空白栏，不覆盖正在编辑的内容
  const remote = await loadProfileDetails()
  if (remote) {
    Object.assign(profile, remote, { community: { ...remote.community } })
    const draftCommunity = editDraft.community as Record<string, string>
    for (const { key } of communityFields) {
      if (!String(draftCommunity[key] ?? '').trim()) draftCommunity[key] = remote.community[key]
    }
    for (const key of ['name', 'phone', 'email', 'role', 'region', 'dataLevel'] as const) {
      if (!String(editDraft[key] ?? '').trim()) editDraft[key] = remote[key]
    }
  }
  try {
    const tree = await localAuthRequest<OrgTreeLite>('org/tree')
    const mine = tree.members?.find((item) => item.userId === auth.user?.id)
    orgInfo.value = { orgName: tree.org?.name || '', title: mine?.title || '' }
    if (tree.org?.name) {
      profile.organization = tree.org.name
      editDraft.organization = tree.org.name
    }
  } catch {
    /* 未加入组织时保持为空 */
  }
})

function resetDraft() {
  profileDraft.replace({ ...profile, community: { ...profile.community } }, true)
  saved.value = false
}

async function saveProfile() {
  if (saving.value) return
  saving.value = true
  profileError.value = ''
  try {
    const identityChanged = (['name', 'phone', 'organization', 'email'] as const).some(
      (key) => editDraft[key] !== profile[key],
    )
    await localAuthRequest('profile', { ...editDraft, ownerId: auth.user?.id })
    if (identityChanged && auth.user?.id) discardPageDraft('qualification', auth.user.id)
    Object.assign(profile, editDraft, { community: { ...editDraft.community } })
    saveProfileDetails({ ...profile, community: { ...profile.community } })
    await auth.verifySession()
    saved.value = true
    profileDraft.replace({ ...profile, community: { ...profile.community } }, true)
  } catch (error) {
    profileError.value = error instanceof Error ? error.message : '资料保存失败'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="doc-page page-container">
    <section v-if="!auth.isLoggedIn" class="doc-guest">
      <LogIn :size="26" />
      <p>登录后可以查看账号信息、案例与消息。</p>
      <RouterLink class="doc-guest__btn" :to="loginTarget">去登录</RouterLink>
    </section>

    <template v-else>
      <header class="doc-account">
        <div class="doc-account__id">
          <strong>{{ accountName }}</strong>
          <span class="doc-account__badge" :class="{ 'is-ok': reviewState === 'approved' }">
            {{ reviewLabel }}
          </span>
        </div>
        <button class="doc-account__action" type="button" @click="$router.push(qualificationLink)">
          <ShieldCheck :size="14" />
          {{ qualificationText }}
        </button>
      </header>

      <div class="doc-layout">
        <nav class="doc-nav" aria-label="文档信息栏目">
          <p class="doc-nav__label">我的内容</p>
          <button
            type="button"
            class="doc-nav__item"
            :class="{ 'is-active': section === 'profile' }"
            @click="openSection('profile')"
          >
            <UserRound :size="15" />
            <span>个人信息</span>
          </button>
          <button
            type="button"
            class="doc-nav__item"
            :class="{ 'is-active': section === 'documents' }"
            @click="openSection('documents')"
          >
            <FolderOpen :size="15" />
            <span>我的文档</span>
          </button>

          <p class="doc-nav__label">账户安全</p>
          <button
            type="button"
            class="doc-nav__item"
            :class="{ 'is-active': section === 'password' }"
            @click="openSection('password')"
          >
            <KeyRound :size="15" />
            <span>修改密码</span>
          </button>
        </nav>

        <section class="doc-body">
          <div v-if="section === 'documents'" class="doc-panel">
            <p v-if="documentLoading" class="doc-docs__empty">正在加载…</p>
            <p v-else-if="!documentGroups.length" class="doc-docs__empty">
              还没有生成过文档。在对话里让智能体整理成 Word / Excel / PDF 即可。
            </p>
            <div v-else class="doc-docs">
              <section v-for="group in documentGroups" :key="group.id" class="doc-docs__group">
                <button
                  class="doc-docs__head"
                  type="button"
                  :aria-expanded="!collapsedDocGroups.includes(group.id)"
                  @click="toggleDocGroup(group.id)"
                >
                  <ChevronRight
                    :size="13"
                    class="doc-docs__chevron"
                    :class="{ 'is-open': !collapsedDocGroups.includes(group.id) }"
                    aria-hidden="true"
                  />
                  <span class="doc-docs__title">{{ group.title }}</span>
                  <span class="doc-docs__meta">
                    {{ group.documents.length }} 个文档 · {{ documentTime(group.documents[0]?.createdAt) }}
                  </span>
                </button>
                <ul v-show="!collapsedDocGroups.includes(group.id)" class="doc-docs__list">
                  <li v-for="document in group.documents" :key="document.id" class="doc-docs__item">
                    <span class="doc-docs__name">{{ document.filename }}</span>
                    <span class="doc-docs__meta">
                      {{ (document.ext || 'docx').toUpperCase() }} · {{ documentSize(document.size) }}
                    </span>
                    <span class="doc-docs__actions">
                      <a :href="documentUrl(document.id) + '/preview'" target="_blank" rel="noopener">
                        预览
                      </a>
                      <a :href="documentUrl(document.id)" :download="document.filename">下载</a>
                    </span>
                  </li>
                </ul>
              </section>
            </div>
          </div>

          <div v-else-if="section === 'password'" class="doc-panel doc-panel--password">
            <PasswordSettings />
          </div>

          <div v-else class="doc-panel">
            <form class="doc-form" @submit.prevent="saveProfile">
              <label class="doc-form__locked">
                <span>所属机构</span>
                <input :value="orgInfo.orgName || '尚未加入组织'" disabled />
              </label>
              <label class="doc-form__locked">
                <span>职位</span>
                <input :value="orgInfo.title || '尚未设置'" disabled />
              </label>
              <label v-for="field in fields" :key="field.key">
                <span>{{ field.label }}</span>
                <input
                  v-model.trim="editDraft[field.key]"
                  :type="field.type"
                  :placeholder="field.placeholder"
                />
              </label>
              <details class="doc-community">
                <summary class="doc-community__head">
                  <span class="doc-community__title">社区信息</span>
                  <span class="doc-community__meta">
                    选填 · 已填 {{ filledCommunity }}/{{ communityFields.length }}
                  </span>
                  <ChevronDown :size="15" class="doc-community__arrow" aria-hidden="true" />
                </summary>
                <div class="doc-community__body">
                  <p class="doc-community__tip">
                    这些信息只用于让回答更贴合你所在的社区，不填也能正常使用；已填的项会在对话开始时告诉 AI。
                  </p>
                  <div class="doc-community__grid">
                    <label v-for="item in communityFields" :key="item.key" class="doc-community__field">
                      <span>{{ item.label }}</span>
                      <input
                        v-model.trim="editDraft.community[item.key]"
                        :placeholder="item.placeholder"
                      />
                    </label>
                  </div>
                </div>
              </details>
              <div class="doc-form__actions">
                <button class="doc-save" type="submit" :disabled="saving">
                  {{ saving ? '保存中…' : '保存修改' }}
                </button>
                <button class="doc-cancel" type="button" @click="resetDraft">还原</button>
                <span v-if="saved" class="doc-saved">已保存</span>
              </div>
            </form>
            <p v-if="profileError" class="doc-error" role="alert">{{ profileError }}</p>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.doc-page {
  padding-block: 18px 36px;
}
.doc-guest {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 44px 20px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: #fff;
  color: #a89ea3;
  text-align: center;
}
.doc-guest p {
  margin: 0;
  font-size: 13px;
}
.doc-guest__btn {
  margin-top: 4px;
  padding: 8px 22px;
  border-radius: 999px;
  background: linear-gradient(135deg, #a40011, #c81623);
  color: #fff;
  font-size: 12px;
  text-decoration: none;
}

/* 账号条 */
.doc-account {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: #fff;
}
.doc-account__id {
  display: flex;
  align-items: center;
  gap: 9px;
}
.doc-account__id strong {
  font-size: 15px;
  font-weight: 600;
}
.doc-account__badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f4f1f2;
  color: #a99da3;
  font-size: 11px;
}
.doc-account__badge.is-ok {
  background: #fbeff1;
  color: var(--color-brand);
}
.doc-account__action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 13px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #5b5156;
  font-size: 12px;
  cursor: pointer;
}
.doc-account__action:hover {
  border-color: #f0d6da;
  background: #fdf7f8;
  color: var(--color-brand);
}

/* 两栏 */
.doc-layout {
  display: grid;
  gap: 16px;
  margin-top: 14px;
  grid-template-columns: 186px minmax(0, 1fr);
  align-items: start;
}
.doc-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 8px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: #fff;
}
.doc-nav__label {
  margin: 8px 8px 4px;
  color: #b0a5ab;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
}
.doc-nav__label:first-child {
  margin-top: 2px;
}
.doc-nav__item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #574c51;
  font-size: 13px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease;
}
.doc-nav__item:hover {
  background: #fdf3f4;
  color: var(--color-brand);
}
.doc-nav__item.is-active {
  background: #fbecee;
  color: var(--color-brand);
  font-weight: 600;
}
.doc-body {
  min-width: 0;
}
.doc-panel {
  padding: 16px 18px 18px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: #fff;
}
.doc-form {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
}
.doc-form label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  color: #6d6167;
  font-size: 12px;
}
.doc-form input {
  height: 34px;
  padding: 0 11px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: #fff;
  color: #2a2226;
  font-size: 13px;
}
.doc-form input::placeholder {
  color: #c2b8bd;
}
.doc-form__locked input {
  border-style: dashed;
  background: #faf7f8;
  color: #7d7075;
  cursor: not-allowed;
}
.doc-form input:focus {
  border-color: #e2aeb7;
  outline: 2px solid rgba(200, 22, 35, 0.12);
}
.doc-community {
  grid-column: 1 / -1;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: #fff;
  overflow: hidden;
}
.doc-community__head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  list-style: none;
  cursor: pointer;
  background: linear-gradient(180deg, #ffffff, #fdfbfb);
}
.doc-community__head::-webkit-details-marker {
  display: none;
}
.doc-community[open] .doc-community__head {
  border-bottom: 1px solid #f1eae8;
}
.doc-community__title {
  color: #5f2a2f;
  font-size: 13px;
  font-weight: 600;
}
.doc-community__meta {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f8f1f0;
  color: #a2948f;
  font-size: 11px;
}
.doc-community__arrow {
  margin-left: auto;
  color: #b09a94;
  transition: transform 0.15s ease;
}
.doc-community[open] .doc-community__arrow {
  transform: rotate(180deg);
}
.doc-community__body {
  padding: 2px 14px 16px;
}
.doc-community__tip {
  margin: 10px 0 14px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fbf6f3;
  color: #8a7a72;
  font-size: 12px;
  line-height: 1.7;
}
.doc-community__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 12px 16px;
}
.doc-community__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: #6d6167;
  font-size: 12px;
}
.doc-community__field input {
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: #fff;
  color: #2a2226;
  font-size: 13px;
}
.doc-community__field input::placeholder {
  color: #c2b8bd;
}
.doc-community__field input:focus {
  border-color: #e2aeb7;
  outline: 2px solid rgba(200, 22, 35, 0.12);
}
.doc-form__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  grid-column: 1 / -1;
}
.doc-save {
  padding: 8px 20px;
  border: 0;
  border-radius: 999px;
  background: linear-gradient(135deg, #a40011, #c81623);
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}
.doc-save:disabled {
  opacity: 0.65;
  cursor: default;
}
.doc-cancel {
  padding: 8px 16px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #6d6167;
  font-size: 12px;
  cursor: pointer;
}
.doc-saved {
  color: #2f7d4f;
  font-size: 12px;
}
.doc-error {
  margin: 10px 0 0;
  color: #b5333f;
  font-size: 12px;
}
/* 密码表单：去掉全局的卡片外观，直接铺在面板里 */
.doc-panel--password :deep(.local-account-section) {
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.doc-panel--password :deep(.local-account-form) {
  max-width: 420px;
  gap: 12px;
  margin: 0;
}
.doc-panel--password :deep(.local-account-form label) {
  gap: 5px;
  color: #6d6167;
  font-size: 12px;
}
.doc-panel--password :deep(.local-account-form input) {
  padding: 8px 11px;
  border-radius: 9px;
  font-size: 13px;
}
/* 我的文档：对话（一级）→ 文档（二级） */
.doc-docs {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.doc-docs__empty {
  margin: 0;
  padding: 24px 0;
  color: #a89ea3;
  font-size: 13px;
  text-align: center;
}
.doc-docs__group {
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 10px;
}
.doc-docs__head {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border: 0;
  border-bottom: 1px solid transparent;
  background: #faf7f8;
  color: #2a2226;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.doc-docs__head[aria-expanded='true'] {
  border-bottom-color: var(--color-border);
}
.doc-docs__head:hover {
  color: var(--color-brand);
}
.doc-docs__chevron {
  flex: 0 0 auto;
  color: #b0a5ab;
  transition: transform 0.18s ease;
}
.doc-docs__chevron.is-open {
  transform: rotate(90deg);
}
.doc-docs__title {
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.doc-docs__meta {
  flex: 0 0 auto;
  color: #a89ea3;
  font-size: 11px;
}
.doc-docs__head .doc-docs__meta {
  margin-left: auto;
}
.doc-docs__list {
  margin: 0;
  padding: 4px 6px 8px;
  list-style: none;
}
.doc-docs__item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 6px;
  border-radius: 8px;
  font-size: 13px;
}
.doc-docs__item + .doc-docs__item {
  border-top: 1px solid #f4eff1;
}
.doc-docs__item:hover {
  background: #fdf7f8;
}
.doc-docs__name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: #2a2226;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.doc-docs__actions {
  display: flex;
  flex: 0 0 auto;
  gap: 10px;
}
.doc-docs__actions a {
  color: var(--color-brand);
  font-size: 12px;
  text-decoration: none;
}
.doc-docs__actions a:hover {
  text-decoration: underline;
}
@media (max-width: 900px) {
  .doc-layout {
    grid-template-columns: 1fr;
  }
  .doc-nav {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
  }
  .doc-nav__label {
    display: none;
  }
  .doc-nav__item {
    padding: 7px 11px;
    border: 1px solid var(--color-border);
  }
  /* 窄屏全部单列，避免 minmax(220px) 把内容撑出屏幕 */
  .doc-form,
  .doc-community__grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .doc-panel {
    padding: 14px;
  }
}
</style>
