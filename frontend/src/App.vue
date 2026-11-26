<script setup lang="ts">
import { provide, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from './shared/layouts/AppLayout.vue'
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
  if (auth.isLoggedIn || route.meta.authPage === true || route.meta.guest === true) return
  const target =
    event.target instanceof Element
      ? event.target.closest('a,button,input,select,textarea,[role="button"]')
      : null
  if (!target) return
  if (target.closest('.busy-status')) return
  if (target.tagName === 'A' && target.getAttribute('href')?.startsWith('/login')) return
  event.preventDefault()
  event.stopPropagation()
  const href = target.getAttribute('href') || target.getAttribute('data-login-redirect')
  let destination = route.fullPath
  if (href) {
    try {
      const url = new URL(href, window.location.origin)
      // href 带部署 base（/yixintong/chat），而 router 路径不带，先剥离再当作跳转目标。
      if (url.origin === window.location.origin)
        destination = stripAppBase(url.pathname) + url.search + url.hash
    } catch {
      /* Unrecognized buttons fall back to the current page. */
    }
  }
  requestLogin(destination)
}
</script>
<template>
  <div @click.capture="guardClick"><AppLayout /></div>
</template>
