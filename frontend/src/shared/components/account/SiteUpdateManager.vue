<script setup lang="ts">
import { onMounted, ref, toRefs, onBeforeUnmount } from 'vue'
import { siteUpdateRequest, type SiteRelease } from '../../api/siteUpdate'
import { usePageDraft } from '../../utils/pageDraft'
const updateDraft = usePageDraft('admin-update-form', () => ({
  version: '',
  notes: '',
  targets: '',
  windowsUrl: '',
  macUrl: '',
  windowsHash: '',
  macHash: '',
}))
const { version, notes, targets, windowsUrl, macUrl, windowsHash, macHash } = toRefs(
  updateDraft.form,
)
const currentVersion = ref(''),
  message = ref(''),
  busy = ref(false)
let disposed = false
onBeforeUnmount(() => {
  disposed = true
})
function fill(release: SiteRelease | null) {
  version.value = release?.version || ''
  notes.value = release?.notes || ''
  targets.value = release?.targets?.join('、') || ''
  windowsUrl.value = release?.downloads.win32.url || ''
  macUrl.value = release?.downloads.darwin.url || ''
  windowsHash.value = release?.downloads.win32.sha256 || ''
  macHash.value = release?.downloads.darwin.sha256 || ''
}
async function load() {
  try {
    const result = await siteUpdateRequest<{
      current_version: string
      release: SiteRelease | null
    }>('admin/site-update')
    if (disposed) return
    currentVersion.value = result.current_version
    if (!updateDraft.hasDraft()) fill(result.release)
  } catch (error) {
    message.value = error instanceof Error ? error.message : '读取失败'
  }
}
async function submit(remove = false) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  const release: SiteRelease = {
    version: version.value.trim(),
    notes: notes.value,
    targets: targets.value
      .split(/[、,，\n]/)
      .map((x) => x.trim())
      .filter(Boolean),
    downloads: {
      win32: { url: windowsUrl.value.trim(), sha256: windowsHash.value },
      darwin: { url: macUrl.value.trim(), sha256: macHash.value },
    },
  }
  try {
    await siteUpdateRequest('admin/site-update', { release: remove ? null : release })
    message.value = remove
      ? '本机更新提示已撤回。'
      : '更新提示已发布到本机实例；其他电脑需要接入同一个更新源才能收到。'
    if (remove) fill(null)
    updateDraft.replace({ ...updateDraft.form }, true)
  } catch (error) {
    message.value = error instanceof Error ? error.message : '发布失败'
  } finally {
    busy.value = false
  }
}
async function importFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  try {
    if (file.size > 32768) throw new Error('更新清单过大')
    const release = JSON.parse(await file.text()) as SiteRelease
    if (!release.version || !release.downloads?.win32 || !release.downloads?.darwin)
      throw new Error('更新清单格式错误')
    fill(release)
    message.value = '清单已导入，请核对后点击发布。'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '导入失败'
  }
}
onMounted(() => void load())
</script>
<template>
  <section class="update-manager" aria-labelledby="site-update-manager-title">
    <h2 id="site-update-manager-title">网站更新发布 · 最高管理员</h2>
    <p>
      当前版本
      {{
        currentVersion
      }}。更新只替换程序，保留收件人的账户与对话。离线副本不会自动收到你这里的修改。
    </p>
    <form @submit.prevent="submit()">
      <label
        >导入打包脚本生成的清单<input
          type="file"
          accept=".json,application/json"
          @change="importFile"
      /></label>
      <label
        >更新版本<input v-model="version" placeholder="例如1.1.1" required maxlength="14"
      /></label>
      <label
        >通知账户（留空通知所有账户）<input
          v-model="targets"
          placeholder="演示1、演示2"
          maxlength="4200"
      /></label>
      <label class="wide"
        >更新说明<textarea v-model="notes" required maxlength="2000" rows="3" />
      </label>
      <label
        >Windows下载地址<input
          v-model="windowsUrl"
          type="url"
          placeholder="HTTPS地址，尚未上传可留空"
          maxlength="2048"
      /></label>
      <label
        >Mac下载地址<input
          v-model="macUrl"
          type="url"
          placeholder="HTTPS地址，尚未上传可留空"
          maxlength="2048"
      /></label>
      <div class="wide actions">
        <button :disabled="busy" type="submit">发布更新提示</button
        ><button :disabled="busy" type="button" @click="submit(true)">撤回本机提示</button>
      </div>
    </form>
    <p v-if="message" role="status">{{ message }}</p>
    <small
      >下载地址须在你明确要求后再上传配置；未配置时只显示“联系组织者领取更新包”。本入口不会上传文件或同步密码、权限、聊天数据。</small
    >
  </section>
</template>
<style scoped>
.update-manager {
  margin: 24px 0;
  padding: 24px;
  border: 1px solid #e9dcda;
  border-radius: 14px;
  background: #fffaf9;
}
.update-manager h2 {
  margin: 0;
  font-size: 18px;
}
.update-manager p {
  font-size: 13px;
  line-height: 1.7;
  color: #716560;
}
.update-manager form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.update-manager label {
  display: grid;
  gap: 8px;
  font-size: 13px;
}
.update-manager input,
.update-manager textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 11px;
  border: 1px solid #e3dcda;
  border-radius: 8px;
  background: white;
  font: inherit;
}
.wide {
  grid-column: 1/-1;
}
.actions {
  display: flex;
  gap: 12px;
}
.actions button {
  padding: 10px 20px;
  border: 1px solid #821d12;
  border-radius: 24px;
  background: #821d12;
  color: white;
  cursor: pointer;
}
.actions button:last-child {
  background: white;
  color: #821d12;
}
.update-manager small {
  font-size: 12px;
  color: #81716a;
  line-height: 1.7;
}
@media (max-width: 680px) {
  .update-manager form {
    grid-template-columns: 1fr;
  }
}
</style>
