<script setup lang="ts">
import {
  Bell,
  Building2,
  FileText,
  FolderKanban,
  Library,
  LogIn,
  LogOut,
  MessagesSquare,
  Puzzle,
  ShieldCheck,
  UserRound,
} from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import accountAvatar from '../../shared/assets/figma/chat-avatar.png'
import logoRed from '../../shared/assets/figma/brand-logo-red.png'
import { useAuthStore } from '../../shared/stores/auth'
import { useMessagesStore, type WorkspaceMessage } from '../../shared/stores/messages'

const auth = useAuthStore()
const messages = useMessagesStore()
const route = useRoute()
const router = useRouter()
const isChat = computed(() => route.name === 'workspace-chat')
const pageTitle = computed(() =>
  typeof route.meta.title === 'string' ? route.meta.title : '工作区',
)
const loginTarget = computed(() => ({ path: '/login', query: { redirect: route.fullPath } }))

type Panel = 'account' | 'messages' | null
const openPanel = ref<Panel>(null)

function togglePanel(name: Exclude<Panel, null>) {
  openPanel.value = openPanel.value === name ? null : name
}

function closePanels() {
  openPanel.value = null
}

async function logout() {
  openPanel.value = null
  await auth.logout()
  // 退出后回首页；工作区需要登录，留在原地会被重定向到登录页
  void router.push('/')
}

async function openMessage(item: WorkspaceMessage) {
  openPanel.value = null
  if (!item.read) await messages.markRead([item.id]).catch(() => {})
  void router.push({ name: 'workspace-messages', query: { id: item.id } })
}

async function markAllMessages() {
  await messages.markRead(messages.unread.map((item) => item.id)).catch(() => {})
}

function preview(body: string) {
  const text = (body || '').replace(/\s+/g, ' ').trim()
  return text.length > 42 ? `${text.slice(0, 42)}…` : text
}

onMounted(() => {
  window.addEventListener('click', closePanels)
  if (auth.isLoggedIn) void messages.load()
})
onBeforeUnmount(() => window.removeEventListener('click', closePanels))
</script>

<template>
  <div class="workspace-shell">
    <header class="workspace-top">
      <div class="wt-left">
        <RouterLink class="wt-brand" to="/" aria-label="亿心通首页">
          <img :src="logoRed" alt="亿心通 Heartlink Community AI" />
        </RouterLink>
        <span class="wt-split" aria-hidden="true" />
        <span class="wt-title">{{ pageTitle }}</span>
      </div>

      <div class="wt-right" @click.stop>
        <div class="wt-pop-wrap">
          <button
            class="wt-btn"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="openPanel === 'messages'"
            @click="togglePanel('messages')"
          >
            <Bell :size="17" />
            <span v-if="messages.unreadCount" class="wt-dot">
              {{ messages.unreadCount > 9 ? '9+' : messages.unreadCount }}
            </span>
            <span class="wt-tip">消息</span>
          </button>
          <div v-if="openPanel === 'messages'" class="wt-pop wt-pop--messages" role="menu">
            <header>
              <strong>未读消息</strong>
              <button v-if="messages.unreadCount" type="button" @click="markAllMessages">
                全部已读
              </button>
            </header>
            <ul v-if="messages.unread.length">
              <li
                v-for="item in messages.unread.slice(0, 6)"
                :key="item.id"
                @click="openMessage(item)"
              >
                <strong>{{ item.title }}</strong>
                <p>{{ preview(item.body) }}</p>
              </li>
            </ul>
            <p v-else class="wt-empty">没有未读消息</p>
            <RouterLink class="wt-more" to="/workspace/messages" @click="closePanels">
              查看全部消息
            </RouterLink>
          </div>
        </div>

        <template v-if="auth.isLoggedIn">
          <div class="wt-pop-wrap">
            <button
              class="wt-btn wt-btn--avatar"
              type="button"
              aria-haspopup="menu"
              :aria-expanded="openPanel === 'account'"
              @click="togglePanel('account')"
            >
              <img :src="accountAvatar" alt="" />
              <span class="wt-tip">{{ auth.user?.username }}</span>
            </button>
            <div v-if="openPanel === 'account'" class="wt-pop" role="menu">
              <strong>{{ auth.user?.username }}</strong>
              <RouterLink to="/workspace/info?tab=info" role="menuitem" @click="closePanels">
                <UserRound :size="13" /> 个人信息
              </RouterLink>
              <RouterLink
                to="/workspace/info?tab=documents"
                role="menuitem"
                @click="closePanels"
              >
                <FileText :size="13" /> 我的文档
              </RouterLink>
              <!-- 管理员走独立会话，无需退出当前账号或重输用户密码 -->
              <RouterLink to="/manage/login" role="menuitem" @click="closePanels">
                <ShieldCheck :size="13" /> 管理员登录
              </RouterLink>
              <button type="button" role="menuitem" @click="logout">
                <LogOut :size="13" /> 退出登录
              </button>
            </div>
          </div>
        </template>
        <RouterLink v-else class="wt-login" :to="loginTarget">
          <LogIn :size="14" />
          <span>登录</span>
        </RouterLink>
      </div>
    </header>

    <aside class="workspace-rail">
      <nav class="ws-nav" aria-label="工作区模块">
        <RouterLink
          to="/workspace/chat"
          class="ws-icon"
          active-class="is-active"
          aria-label="社区书记智能体"
        >
          <MessagesSquare :size="19" />
          <span class="ws-tip">社区书记智能体</span>
        </RouterLink>
        <RouterLink
          to="/workspace/messages"
          class="ws-icon"
          active-class="is-active"
          aria-label="消息"
        >
          <Bell :size="19" />
          <span v-if="messages.unreadCount" class="ws-badge">
            {{ messages.unreadCount > 9 ? '9+' : messages.unreadCount }}
          </span>
          <span class="ws-tip">消息</span>
        </RouterLink>
        <RouterLink
          to="/workspace/organization"
          class="ws-icon"
          active-class="is-active"
          aria-label="组织架构"
        >
          <Building2 :size="19" />
          <span class="ws-tip">组织架构</span>
        </RouterLink>
        <RouterLink
          to="/workspace/cases"
          class="ws-icon"
          active-class="is-active"
          aria-label="我的案例"
        >
          <FolderKanban :size="19" />
          <span class="ws-tip">我的案例</span>
        </RouterLink>
        <RouterLink
          to="/workspace/library"
          class="ws-icon"
          active-class="is-active"
          aria-label="资料库"
        >
          <Library :size="19" />
          <span class="ws-tip">资料库</span>
        </RouterLink>
        <RouterLink
          to="/workspace/plugins"
          class="ws-icon"
          active-class="is-active"
          aria-label="插件市场"
        >
          <Puzzle :size="19" />
          <span class="ws-tip">插件市场</span>
        </RouterLink>
        <RouterLink
          to="/workspace/info"
          class="ws-icon"
          active-class="is-active"
          aria-label="个人信息"
        >
          <UserRound :size="19" />
          <span class="ws-tip">个人信息</span>
        </RouterLink>
      </nav>
    </aside>

    <div class="workspace-body" :class="{ 'workspace-body--chat': isChat }">
      <RouterView />
    </div>
  </div>
</template>

<style scoped>
.workspace-shell {
  display: grid;
  height: 100%;
  min-height: 0;
  flex: 1;
  grid-template-columns: 64px minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
  background: #fbfafb;
}
.workspace-top {
  display: flex;
  grid-column: 1 / -1;
  height: 56px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 18px 0 16px;
  border-bottom: 1px solid var(--color-border);
  background: #fff;
}
.wt-left {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 12px;
}
.wt-brand img {
  display: block;
  width: 94px;
  height: auto;
}
.wt-split {
  width: 1px;
  height: 20px;
  background: var(--color-border);
}
.wt-title {
  flex: 0 0 auto;
  color: #2a2226;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.wt-right {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
}
.wt-btn {
  position: relative;
  display: inline-flex;
  width: 34px;
  height: 34px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #776a70;
  cursor: pointer;
  text-decoration: none;
  transition: background 0.16s ease, color 0.16s ease;
}
.wt-btn:hover {
  background: #fdf3f4;
  color: var(--color-brand);
}
.wt-btn--avatar img {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  object-fit: cover;
}
.wt-login {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 14px;
  border-radius: 999px;
  background: linear-gradient(135deg, #a40011, #c81623);
  color: #fff;
  font-size: 12px;
  text-decoration: none;
}
.wt-tip {
  position: absolute;
  z-index: 40;
  top: calc(100% + 8px);
  left: 50%;
  padding: 5px 10px;
  border-radius: 8px;
  background: #2a2226;
  color: #fff;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transform: translateX(-50%) translateY(-3px);
  transition: opacity 0.15s ease, transform 0.15s ease;
  box-shadow: 0 6px 16px rgba(42, 34, 38, 0.16);
}
.wt-btn:hover .wt-tip,
.wt-btn:focus-visible .wt-tip {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}
.wt-pop {
  position: absolute;
  z-index: 45;
  top: calc(100% + 10px);
  right: 0;
  display: flex;
  min-width: 156px;
  flex-direction: column;
  gap: 2px;
  padding: 8px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 14px 32px rgba(42, 34, 38, 0.14);
}
.wt-pop strong {
  padding: 4px 8px 6px;
  color: #2a2226;
  font-size: 12px;
  font-weight: 600;
}
.wt-pop a,
.wt-pop button {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #4a4448;
  font-size: 12px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.wt-pop a:hover,
.wt-pop button:hover {
  background: #fdf3f4;
  color: var(--color-brand);
}
.wt-pop-wrap {
  position: relative;
  display: inline-flex;
}
.wt-dot {
  position: absolute;
  top: 1px;
  right: 1px;
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  background: #c81623;
  color: #fff;
  font-size: 10px;
  line-height: 15px;
  text-align: center;
  box-shadow: 0 0 0 2px #fff;
}
.wt-pop--messages {
  width: 330px;
  gap: 0;
  padding: 0;
  overflow: hidden;
}
.wt-pop--messages header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 14px;
  border-bottom: 1px solid #f2eef0;
}
.wt-pop--messages header strong {
  padding: 0;
  font-size: 12.5px;
  font-weight: 600;
}
.wt-pop--messages header button {
  width: auto;
  padding: 0;
  color: var(--color-brand);
  font-size: 12px;
}
.wt-pop--messages ul {
  max-height: 330px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.wt-pop--messages li {
  padding: 10px 14px;
  border-bottom: 1px solid #f7f3f4;
  cursor: pointer;
}
.wt-pop--messages li:last-child {
  border-bottom: none;
}
.wt-pop--messages li:hover {
  background: #fdf7f8;
}
.wt-pop--messages li strong {
  display: block;
  padding: 0;
  color: #2a2226;
  font-size: 12.5px;
  font-weight: 600;
}
.wt-pop--messages li p {
  margin: 3px 0 0;
  overflow: hidden;
  color: #9a9298;
  font-size: 11.5px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wt-empty {
  margin: 0;
  padding: 26px 14px;
  color: #9a9298;
  font-size: 12px;
  text-align: center;
}
.wt-pop--messages .wt-more {
  justify-content: center;
  padding: 10px;
  border-top: 1px solid #f2eef0;
  border-radius: 0;
  color: var(--color-brand);
  font-size: 12px;
}
.wt-pop--messages .wt-more:hover {
  background: #fdf7f8;
}
.ws-badge {
  position: absolute;
  top: 2px;
  right: 2px;
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  background: #c81623;
  color: #fff;
  font-size: 9px;
  line-height: 15px;
  text-align: center;
}
.workspace-rail {
  display: flex;
  height: 100%;
  flex-direction: column;
  align-items: center;
  padding: 14px 0 12px;
  border-right: 1px solid var(--color-border);
  background: #fff;
}
.ws-nav {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.ws-icon {
  position: relative;
  display: inline-flex;
  width: 40px;
  height: 40px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: #776a70;
  cursor: pointer;
  text-decoration: none;
  transition: background 0.16s ease, color 0.16s ease;
}
.ws-icon:hover {
  background: #fdf3f4;
  color: var(--color-brand);
}
.ws-icon.is-active {
  background: #fbe9ec;
  color: var(--color-brand);
}
.ws-icon.is-disabled {
  color: #cbc1c6;
  cursor: default;
}
.ws-icon.is-disabled:hover {
  background: transparent;
  color: #cbc1c6;
}
.ws-tip {
  position: absolute;
  z-index: 40;
  top: 50%;
  left: calc(100% + 12px);
  padding: 5px 10px;
  border-radius: 8px;
  background: #2a2226;
  color: #fff;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transform: translateY(-50%) translateX(-3px);
  transition: opacity 0.15s ease, transform 0.15s ease;
  box-shadow: 0 6px 16px rgba(42, 34, 38, 0.16);
}
.ws-tip::before {
  content: '';
  position: absolute;
  top: 50%;
  right: 100%;
  border: 4px solid transparent;
  border-right-color: #2a2226;
  transform: translateY(-50%);
}
.ws-icon:hover .ws-tip,
.ws-icon:focus-visible .ws-tip {
  opacity: 1;
  transform: translateY(-50%) translateX(0);
}
.workspace-body {
  min-width: 0;
  height: 100%;
  overflow: auto;
  /* 始终预留滚动条宽度，展开折叠内容时页面不会左右跳动 */
  scrollbar-gutter: stable;
  --header-height: 0px;
}
.workspace-body--chat {
  overflow: hidden;
  /* 对话页自身排版，不需要为滚动条预留宽度 */
  scrollbar-gutter: auto;
}
/* 对话页在���作区内按容器高度铺满，避免底部被顶栏挤掉 */
.workspace-body--chat :deep(.chat-page),
.workspace-body--chat :deep(.chat-page--sidebar) {
  height: 100%;
  min-height: 0;
}
@media (max-width: 900px) {
  .workspace-shell {
    grid-template-columns: 1fr;
    grid-template-rows: auto auto minmax(0, 1fr);
  }
  .workspace-top {
    height: 52px;
    padding: 0 12px;
  }
  .wt-brand img {
    width: 78px;
  }
  .workspace-rail {
    height: auto;
    flex-direction: row;
    justify-content: center;
    padding: 6px 12px;
    border-right: 0;
    border-bottom: 1px solid var(--color-border);
  }
  .ws-nav {
    flex-direction: row;
    gap: 4px;
  }
  .ws-icon.is-disabled {
    display: none;
  }
  .ws-tip {
    display: none;
  }
}
</style>
