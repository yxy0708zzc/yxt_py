<script setup lang="ts">
import { provide, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from './shared/layouts/AppLayout.vue'
import { isPublicPath } from './shared/config/navigation'
import { communityKey, createConfiguredCommunityApi } from './site/community/api'
import { useAuthStore } from './shared/stores/auth'
import { stripAppBase } from './shared/utils/appPath'
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const sessionVersion = ref(0)
const api = createConfiguredCommunityApi({
  getToken: () => (auth.isLoggedIn ? 'local-authenticated' : ''),
})
watch(
  () => auth.user?.id,
  () => {
    sessionVersion.value++
  },
)
function requestLogin(destination = route.fullPath) {
  void router.push({
    path: '/login',
    query: { redirect: typeof destination === 'string' ? destination : route.fullPath },
  })
}
provide(communityKey, { api, sessionVersion, requestLogin })
function guardClick(event: MouseEvent) {
  if (auth.isLoggedIn) return
  const target =
    event.target instanceof Element
      ? event.target.closest('a,button,input,select,textarea,[role="button"]')
      : null
  if (!target) return
  if (target.closest('.busy-status')) return

  // 链接：只拦"会进受保护页面"的那些，首页/产品/社区/案例库/关于/联系照常浏览
  if (target.tagName === 'A') {
    const href = target.getAttribute('href')
    if (!href) return
    let url: URL
    try {
      url = new URL(href, window.location.origin)
    } catch {
      return
    }
    if (url.origin !== window.location.origin) return
    // href 带部署 base（/yixintong/chat），而 router 路径不带，先剥离再判断。
    const path = stripAppBase(url.pathname)
    // /manage 是平台管理员的独立会话（yxt_platform），不能被用户登录守卫拦下来，
    // 否则「管理员登录」会被改写成 /login?redirect=/manage/login，看起来点了没反应。
    if (path.startsWith('/login') || path.startsWith('/manage') || isPublicPath(path)) return
    event.preventDefault()
    event.stopPropagation()
    requestLogin(path + url.search + url.hash)
    return
  }

  // 非链接按钮：只有显式声明了跳转目标才接管，其余交给页面自己处理
  const redirect = target.getAttribute('data-login-redirect')
  if (!redirect) return
  event.preventDefault()
  event.stopPropagation()
  requestLogin(redirect)
}
</script>
<template>
  <div @click.capture="guardClick"><AppLayout /></div>
</template>
