<script setup lang="ts">
// 插件市场（管理端）：只有平台管理员能上传。
// 插件是声明式清单（manifest.json），不含可执行代码；上传即新建版本并上架。
import { computed, onMounted, ref } from 'vue'
import { Lock, Package, Puzzle, ShieldCheck, Upload } from 'lucide-vue-next'
import { manageApi, type ManagePlugin, type ManagePluginInstall } from '../api'

const loading = ref(true)
const error = ref('')
const notice = ref('')
const plugins = ref<ManagePlugin[]>([])
const directory = ref('')

const file = ref<File | null>(null)
const changelog = ref('')
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const busyId = ref('')

const installs = ref<ManagePluginInstall[]>([])
const installsFor = ref('')
const installsLoading = ref(false)

const published = computed(() => plugins.value.filter((item) => item.status === 'published').length)
const totalInstalls = computed(() =>
  plugins.value.reduce((sum, item) => sum + item.installs, 0),
)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await manageApi.plugins()
    plugins.value = data.plugins
    directory.value = data.directory
  } catch (e) {
    error.value = e instanceof Error ? e.message : '插件列表加载失败'
  } finally {
    loading.value = false
  }
}

function pickFile(event: Event) {
  const input = event.target as HTMLInputElement
  file.value = input.files?.[0] ?? null
  notice.value = ''
  error.value = ''
}

async function submit() {
  if (uploading.value) return
  if (!file.value) {
    error.value = '请先选择插件 zip（根目录要有 manifest.json）'
    return
  }
  uploading.value = true
  error.value = ''
  notice.value = ''
  try {
    const result = await manageApi.uploadPlugin(file.value, changelog.value.trim())
    notice.value = `已上架「${result.name}」v${result.version}`
    file.value = null
    changelog.value = ''
    if (fileInput.value) fileInput.value.value = ''
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '上传失败'
  } finally {
    uploading.value = false
  }
}

async function setStatus(item: ManagePlugin) {
  if (busyId.value) return
  busyId.value = item.id
  error.value = ''
  notice.value = ''
  try {
    const next = item.status === 'published' ? 'offline' : 'published'
    await manageApi.setPluginStatus(item.id, next)
    notice.value = `${item.name} 已${next === 'published' ? '上架' : '下架'}`
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败'
  } finally {
    busyId.value = ''
  }
}

async function showInstalls(item: ManagePlugin) {
  if (installsFor.value === item.id) {
    installsFor.value = ''
    installs.value = []
    return
  }
  installsFor.value = item.id
  installsLoading.value = true
  installs.value = []
  try {
    installs.value = (await manageApi.pluginInstalls(item.id)).installs
  } catch (e) {
    error.value = e instanceof Error ? e.message : '安装记录加载失败'
  } finally {
    installsLoading.value = false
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
  <section class="plugins-admin">
    <header class="plugins-admin__head">
      <div>
        <h1>插件市场</h1>
        <p>只有平台管理员能上传；插件是声明式清单（提示词片段、模式名、入口链接），不会执行代码</p>
      </div>
      <button type="button" class="refresh" :disabled="loading" @click="load">
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </header>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="ok">{{ notice }}</p>

    <div class="summary">
      <span><Puzzle :size="14" /> {{ plugins.length }} 个插件</span>
      <span><ShieldCheck :size="14" /> {{ published }} 个已上架</span>
      <span><Package :size="14" /> {{ totalInstalls }} 次安装</span>
    </div>

    <article class="panel">
      <header class="panel__head">
        <h2>上传插件包</h2>
        <p class="panel__hint">
          zip 根目录放 manifest.json（可附 README.md、截图）；slug + 版本号唯一，重新上传同版本会覆盖该版本
        </p>
      </header>

      <form class="upload" @submit.prevent="submit">
        <label class="upload__file">
          <Upload :size="15" />
          <span>{{ file ? file.name : '选择插件 zip' }}</span>
          <input ref="fileInput" type="file" accept=".zip" @change="pickFile" />
        </label>
        <input
          v-model="changelog"
          type="text"
          maxlength="200"
          placeholder="更新说明（可选，最多 200 字）"
        />
        <button type="submit" :disabled="uploading">{{ uploading ? '上传中…' : '上传并上架' }}</button>
      </form>

      <p class="upload__path">
        <Lock :size="12" /> 包体存放目录：{{ directory || 'data/plugins' }}
      </p>
    </article>

    <article class="panel">
      <header class="panel__head">
        <h2>已上传（{{ plugins.length }}）</h2>
      </header>

      <p v-if="loading" class="state">加载中…</p>
      <ul v-else-if="plugins.length" class="list">
        <li v-for="item in plugins" :key="item.id">
          <div class="list__main">
            <span class="list__icon">{{ item.icon }}</span>
            <div class="list__text">
              <strong>{{ item.name }} <em>v{{ item.version }}</em></strong>
              <span>{{ item.category }} · {{ item.slug }} · 更新于 {{ time(item.updatedAt) }}</span>
              <p v-if="item.summary">{{ item.summary }}</p>
            </div>
          </div>
          <div class="list__meta">
            <span class="badge" :class="{ 'is-off': item.status !== 'published' }">
              {{ item.status === 'published' ? '已上架' : item.status === 'offline' ? '已下架' : '草稿' }}
            </span>
            <span>{{ item.versions }} 个版本</span>
            <button type="button" class="linkish" @click="showInstalls(item)">
              {{ item.installs }} 人安装{{ installsFor === item.id ? ' · 收起' : '' }}
            </button>
            <button
              type="button"
              class="action"
              :disabled="busyId === item.id"
              @click="setStatus(item)"
            >
              {{ item.status === 'published' ? '下架' : '上架' }}
            </button>
          </div>

          <div v-if="installsFor === item.id" class="installs">
            <p v-if="installsLoading" class="state">加载中…</p>
            <p v-else-if="!installs.length" class="state">还没有用户安装</p>
            <ul v-else>
              <li v-for="row in installs" :key="row.userId">
                <strong>{{ row.username }}</strong>
                <span>v{{ row.version }}</span>
                <span :class="{ 'is-off': !row.enabled }">{{ row.enabled ? '使用中' : '已关闭' }}</span>
                <span>{{ time(row.installedAt) }}</span>
              </li>
            </ul>
          </div>
        </li>
      </ul>
      <div v-else class="empty">
        <Puzzle :size="22" />
        <strong>还没有插件</strong>
        <span>用上面的表单上传第一个插件包</span>
      </div>
    </article>
  </section>
</template>

<style scoped>
.plugins-admin__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.plugins-admin__head h1 {
  margin: 0;
  font-size: 22px;
}
.plugins-admin__head p {
  margin: 4px 0 0;
  color: #8a8589;
  font-size: 13px;
}
.refresh {
  height: 32px;
  padding: 0 14px;
  border: 1px solid #e2dcdd;
  border-radius: 999px;
  background: #fff;
  color: #5d565a;
  font-size: 12.5px;
  cursor: pointer;
}
.error {
  margin: 0 0 12px;
  color: #b5121f;
  font-size: 12.5px;
}
.ok {
  margin: 0 0 12px;
  color: #2f8f5b;
  font-size: 12.5px;
}
.summary {
  display: flex;
  gap: 16px;
  margin-bottom: 14px;
  color: #8a8589;
  font-size: 12.5px;
}
.summary span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.panel {
  margin-bottom: 14px;
  padding: 16px 18px;
  border: 1px solid #eee7e8;
  border-radius: 14px;
  background: #fff;
}
.panel__head {
  margin-bottom: 12px;
}
.panel__head h2 {
  margin: 0;
  font-size: 15px;
}
.panel__hint {
  margin: 4px 0 0;
  color: #a49a9e;
  font-size: 12px;
}
.upload {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
}
.upload__file {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border: 1px dashed #ddD5d7;
  border-radius: 10px;
  background: #fdfbfb;
  color: #6b626a;
  font-size: 12.5px;
  cursor: pointer;
}
.upload__file input {
  display: none;
}
.upload input[type='text'] {
  flex: 1;
  min-width: 200px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid #eee7e8;
  border-radius: 10px;
  font-size: 12.5px;
  outline: none;
}
.upload input[type='text']:focus {
  border-color: #e0b8c0;
}
.upload button {
  height: 34px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  background: linear-gradient(135deg, #a40011, #c81623);
  color: #fff;
  font-size: 12.5px;
  cursor: pointer;
}
.upload button:disabled {
  opacity: 0.6;
  cursor: default;
}
.upload__path {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 10px 0 0;
  color: #a49a9e;
  font-size: 11.5px;
}
.list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.list > li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px 14px;
  padding: 12px 0;
  border-top: 1px solid #f4eff0;
}
.list > li:first-child {
  border-top: 0;
}
.list__main {
  display: flex;
  min-width: 0;
  gap: 10px;
}
.list__icon {
  display: grid;
  flex: none;
  width: 36px;
  height: 36px;
  place-items: center;
  border-radius: 10px;
  background: #fdf0f2;
  font-size: 18px;
}
.list__text {
  min-width: 0;
}
.list__text strong {
  display: block;
  font-size: 13.5px;
}
.list__text em {
  color: #a49a9e;
  font-size: 11px;
  font-style: normal;
}
.list__text span {
  color: #a49a9e;
  font-size: 11.5px;
}
.list__text p {
  margin: 4px 0 0;
  color: #6b626a;
  font-size: 12px;
}
.list__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #8a8589;
  font-size: 11.5px;
}
.badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: #fdeef0;
  color: #920303;
  font-size: 10.5px;
}
.badge.is-off {
  background: #f1ecee;
  color: #8a8589;
}
.linkish {
  border: 0;
  background: none;
  color: #6b626a;
  font-size: 11.5px;
  cursor: pointer;
  text-decoration: underline;
}
.action {
  height: 26px;
  padding: 0 12px;
  border: 1px solid #e2dcdd;
  border-radius: 999px;
  background: #fff;
  color: #5d565a;
  font-size: 11.5px;
  cursor: pointer;
}
.action:hover:not(:disabled) {
  border-color: #e0b8c0;
  color: #920303;
}
.action:disabled {
  opacity: 0.55;
  cursor: default;
}
.installs {
  grid-column: 1 / -1;
  padding: 10px 12px;
  border-radius: 10px;
  background: #faf7f8;
}
.installs ul {
  display: flex;
  margin: 0;
  padding: 0;
  flex-direction: column;
  gap: 6px;
  list-style: none;
}
.installs li {
  display: flex;
  gap: 10px;
  align-items: center;
  color: #6b626a;
  font-size: 12px;
}
.installs .is-off {
  color: #b3aaaf;
}
.state {
  margin: 0;
  color: #8a7d82;
  font-size: 12.5px;
}
.empty {
  display: flex;
  min-height: 160px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: #b3aaaf;
}
.empty strong {
  color: #6b626a;
  font-size: 13.5px;
  font-weight: 500;
}
.empty span {
  font-size: 12px;
}
</style>
