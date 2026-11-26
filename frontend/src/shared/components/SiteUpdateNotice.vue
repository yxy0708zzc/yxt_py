<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useRoute } from 'vue-router'
import { siteUpdateRequest, type SiteUpdateStatus } from '../api/siteUpdate'
const auth = useAuthStore(), route = useRoute()
const status = ref<SiteUpdateStatus | null>(null), dismissed = ref('')
let interval: ReturnType<typeof setInterval> | undefined, sequence = 0
async function check() {
  const ownSequence = ++sequence, userId = auth.user?.id
  if (!userId) { status.value = null; return }
  try {
    const result = await siteUpdateRequest<SiteUpdateStatus>('site/update')
    if (sequence === ownSequence && userId === auth.user?.id) status.value = result
  } catch { /* Update checks never block navigation or offline use. */ }
}
watch(() => auth.user?.id, () => { status.value = null; dismissed.value = ''; void check() }, { immediate: true })
watch(() => route.path, value => { if (value === '/' && auth.isLoggedIn) void check() })
onMounted(() => { interval = setInterval(() => { if (document.visibilityState === 'visible') void check() }, 300000) })
onBeforeUnmount(() => { ++sequence; if (interval) clearInterval(interval) })
</script>
<template>
  <aside v-if="route.path === '/' && auth.isLoggedIn && status?.update && dismissed !== status.update.version" class="site-update-notice" role="status">
    <div><strong>亿心通有新版本 · {{ status.update.version }}</strong><p>{{ status.update.notes }}</p><small>完整解压新版后，运行“更新官网”导入旧版文件夹，即可保留自己的密码与对话。</small></div>
    <div class="update-actions">
      <template v-for="(download, platform) in status.update.downloads" :key="platform">
        <a v-if="download.url" :href="download.url" target="_blank" rel="noopener noreferrer">下载{{ platform === 'win32' ? 'Windows' : 'Mac' }}版</a>
      </template>
      <span v-if="!status.update.downloads.win32.url && !status.update.downloads.darwin.url">请联系组织者领取更新包</span>
      <button type="button" @click="dismissed = status.update.version" aria-label="稍后更新">稍后</button>
    </div>
  </aside>
</template>
<style scoped>
.site-update-notice{display:flex;align-items:center;justify-content:space-between;gap:20px;margin:20px auto 0;padding:20px 24px;width:min(calc(100% - 48px),1100px);box-sizing:border-box;background:#fff5f3;border:1px solid #e4c6c0;border-radius:14px;color:#791c10}
.site-update-notice p{margin:7px 0;white-space:pre-line;font-size:14px}.site-update-notice small{color:#706967;font-size:12px}.update-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;flex-shrink:0}.update-actions a,.update-actions button{padding:9px 16px;border:0;border-radius:22px;background:#821d12;color:white;text-decoration:none;cursor:pointer;font-size:13px}.update-actions button{background:white;color:#821d12}.update-actions span{font-size:13px}@media(max-width:800px){.site-update-notice{align-items:flex-start;flex-direction:column}}
</style>
