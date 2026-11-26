<script setup lang="ts">
import { computed, onErrorCaptured, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import BusyStatus from '../components/BusyStatus.vue'
import AppFooter from '../components/AppFooter.vue'
import AppNav from '../components/AppNav.vue'
import SiteUpdateNotice from '../components/SiteUpdateNotice.vue'
import { useAuthStore } from '../stores/auth'

const route = useRoute()
const auth = useAuthStore()
const immersive = computed(() => route.meta.immersive === true)
// chrome === false：应用内页面（工作区等）不渲染站点顶栏与页脚
const bare = computed(() => route.meta.chrome === false)
const routeError = ref('')
const onBusy = () => {
  routeError.value = 'busy'
}
onMounted(() => window.addEventListener('yxt:page-busy', onBusy))
onBeforeUnmount(() => window.removeEventListener('yxt:page-busy', onBusy))

watch(
  () => route.fullPath,
  () => {
    routeError.value = ''
  },
)

onErrorCaptured((error) => {
  console.error('页面运行异常', error)
  routeError.value = error instanceof Error ? error.message : '页面暂时无法显示'
  return false
})
</script>

<template>
  <div class="app-shell" :class="{ 'app-shell--bare': bare }">
    <AppNav v-if="!bare" />
    <SiteUpdateNotice />
    <main id="main-content" class="app-main" :class="{ 'app-main--immersive': immersive }">
      <section v-if="routeError" class="route-recovery" role="alert">
        <BusyStatus />
      </section>
      <RouterView v-else v-slot="{ Component }">
        <component :is="Component" :key="`${auth.user?.id || 'visitor'}:${String(route.name)}`" />
      </RouterView>
    </main>
    <AppFooter v-if="!immersive && !bare" />
  </div>
</template>

<style scoped>
.app-shell--bare {
  height: 100dvh;
  overflow: hidden;
}
.app-shell--bare .app-main {
  display: flex;
  overflow: hidden;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}
.route-recovery {
  display: grid;
  min-height: 680px;
  place-items: center;
  align-content: center;
  gap: 12px;
  padding: 60px 24px;
  background: #fff;
  text-align: center;
}
.route-recovery img {
  width: 240px;
  max-width: 75%;
}
.route-recovery h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: 25px;
}
.route-recovery p {
  max-width: 560px;
  margin: 0;
  color: var(--color-muted);
  font-size: 13px;
}
.route-recovery button {
  min-height: 46px;
  margin-top: 10px;
  padding: 0 34px;
  border: 0;
  border-radius: 999px;
  color: #fff;
  background: var(--color-brand);
  cursor: pointer;
}
</style>
