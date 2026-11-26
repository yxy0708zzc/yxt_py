<script setup lang="ts">
import { inject, watch } from 'vue'
import { useRoute } from 'vue-router'
import { communityKey } from './api'
import { useResource } from './useResource'
import StatePanel from '../../shared/components/StatePanel.vue'
import { computed } from 'vue'
import { safeDestination } from '../../shared/utils/navigationFlow'
const { api } = inject(communityKey)!
const route = useRoute()
const returnTo = computed(() => {
  const destination = safeDestination(route.query.returnTo, '/community')
  return destination.split(/[?#]/)[0] === '/community' ? destination : '/community'
})
const story = useResource((signal) => api.story(String(route.params.id), signal))
watch(
  () => route.params.id,
  () => {
    story.clear()
    void story.refresh()
  },
  { immediate: true },
)
watch(story.data, (s) => {
  document.title = s ? `${s.title} · 亿心通社区` : '治理故事 · 亿心通'
})
</script>
<template>
  <div class="story-page container">
    <RouterLink :to="returnTo" class="text-button">← 返回社区</RouterLink
    ><StatePanel
      v-if="story.loading.value || story.error.value"
      :loading="story.loading.value"
      :error="story.error.value"
      @retry="story.refresh"
    />
    <article v-else-if="story.data.value">
      <p class="eyebrow">COMMUNITY STORY</p>
      <p class="story-region">{{ story.data.value.regionName }} · {{ story.data.value.topic }}</p>
      <h1>{{ story.data.value.title }}</h1>
      <p class="story-lead">{{ story.data.value.summary }}</p>
      <p class="muted">
        更新于 {{ new Date(story.data.value.updatedAt).toLocaleDateString('zh-CN') }}
      </p>
      <div class="article-body">
        <p v-for="(paragraph, i) in story.data.value.body.split('\n\n')" :key="i">
          {{ paragraph }}
        </p>
      </div>
      <RouterLink :to="`/community?region=${story.data.value.regionCode}`" class="button primary"
        >在地图中查看这个地区 ↗</RouterLink
      >
    </article>
  </div>
</template>

<style scoped src="./community.css"></style>
