<script setup lang="ts">
import { Menu, PanelLeft, X } from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import accountAvatar from '../assets/figma/chat-avatar.png'
import logoLight from '../assets/figma/brand-logo-light.png'
import logoRed from '../assets/figma/brand-logo-red.png'
import { primaryNavigation } from '../config/navigation'
import { useAuthStore } from '../stores/auth'
import { useNavigationStore } from '../stores/navigation'
import { rememberedPageLocation } from '../utils/navigationFlow'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const navigationStore = useNavigationStore()
const { isMenuOpen } = storeToRefs(navigationStore)
const isChat = computed(() =>
  route.name === 'chat' || route.name === 'workspace-chat',
)
const isAuthPage = computed(() => route.meta.authPage === true)
const accountOpen = ref(false)
const resumedNavigation = computed(() => {
  void route.fullPath
  return primaryNavigation.map((item) => ({
    ...item,
    destination: rememberedPageLocation(item.to),
  }))
})

function closeAccountMenu() {
  accountOpen.value = false
}

function toggleAccountMenu() {
  accountOpen.value = !accountOpen.value
}

function toggleChatSidebar() {
  window.dispatchEvent(new CustomEvent('yxt:toggle-chat-sidebar'))
}

async function logout() {
  await auth.logout()
  closeAccountMenu()
  // 退出后回到首页（未登录也能浏览栏目），不强制弹登录页
  void router.push('/')
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeAccountMenu()
}

onMounted(() => {
  window.addEventListener('click', closeAccountMenu)
  window.addEventListener('keydown', onWindowKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('click', closeAccountMenu)
  window.removeEventListener('keydown', onWindowKeydown)
})

watch(
  () => route.fullPath,
  () => {
    navigationStore.closeMenu()
    closeAccountMenu()
  },
)
</script>

<template>
  <header class="site-header" :class="{ 'site-header--chat': isChat }">
    <div class="site-header__inner page-container">
      <RouterLink class="brand" to="/" aria-label="亿心通首页">
        <img :src="isChat ? logoLight : logoRed" alt="亿心通 Heartlink Community Lab" />
      </RouterLink>

      <button
        v-if="isChat"
        class="chat-sidebar-toggle guide-control"
        type="button"
        aria-label="展开或收起左侧功能栏"
        data-guide="点击这里可以展开左侧功能栏"
        @click="toggleChatSidebar"
      >
        <PanelLeft :size="25" stroke-width="1.8" />
      </button>

      <button
        v-if="!isChat && !isAuthPage"
        class="icon-button site-header__menu-button"
        type="button"
        :aria-expanded="isMenuOpen"
        aria-controls="primary-navigation"
        :aria-label="isMenuOpen ? '关闭导航菜单' : '打开导航菜单'"
        @click="navigationStore.toggleMenu"
      >
        <X v-if="isMenuOpen" :size="22" />
        <Menu v-else :size="22" />
      </button>

      <nav
        v-if="!isChat && !isAuthPage"
        id="primary-navigation"
        class="site-header__navigation"
        :class="{ 'site-header__navigation--open': isMenuOpen }"
        aria-label="主导航"
      >
        <RouterLink
          v-for="item in resumedNavigation"
          :key="item.to"
          class="site-header__link"
          :to="item.destination"
        >
          {{ item.label }}
        </RouterLink>

        <RouterLink
          v-if="!auth.isLoggedIn"
          class="header-login header-login--mobile"
          to="/login"
          >登录</RouterLink
        >
      </nav>

      <div class="site-header__actions">
        <RouterLink
          v-if="isAuthPage && !auth.isLoggedIn"
          class="header-login header-login--solo"
          to="/login"
          >登录</RouterLink
        >
        <RouterLink
          v-if="!auth.isLoggedIn && !isAuthPage && !isChat"
          class="header-login header-login--desktop"
          to="/login"
          >登录</RouterLink
        >
        <div
          v-if="auth.isLoggedIn"
          class="account-menu"
          :class="{ 'account-menu--chat': isChat }"
          @click.stop
        >
          <button
            class="account-menu__trigger"
            type="button"
            :aria-expanded="accountOpen"
            aria-haspopup="menu"
            @click="toggleAccountMenu"
          >
            <img :src="accountAvatar" alt="" />
            <span>{{ auth.user?.username || '个人中心' }}</span>
          </button>
          <nav v-if="accountOpen" class="account-menu__panel" aria-label="个人账户" role="menu">
            <RouterLink v-if="!isChat" to="/workspace" role="menuitem">进入应用</RouterLink>
            <span v-if="!isChat" class="account-menu__divider" />
            <RouterLink to="/workspace/info?tab=info" role="menuitem">个人信息</RouterLink>
            <RouterLink to="/workspace/messages" role="menuitem">消息</RouterLink>
            <span class="account-menu__divider" />
            <!-- 管理员入口用独立会话，不需要退出普通账号，也不再要求输入用户密码 -->
            <RouterLink to="/manage/login" role="menuitem" @click="closeAccountMenu"
              >管理员登录</RouterLink
            >
            <button type="button" role="menuitem" @click="logout">退出登录</button>
          </nav>
        </div>
        <RouterLink v-else-if="isChat" class="chat-account" to="/login">登录</RouterLink>
      </div>
    </div>
  </header>
</template>
