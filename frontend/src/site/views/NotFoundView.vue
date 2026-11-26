<script setup lang="ts">
import { ArrowLeft } from 'lucide-vue-next'
</script>

<template>
  <section class="module-intro page-container">
    <p class="module-intro__eyebrow">404</p>
    <h1>页面未找到</h1>
    <p class="module-intro__description">该页面可能已被移动或删除。</p>
    <RouterLink class="text-link" to="/">
      <ArrowLeft :size="18" aria-hidden="true" />
      返回首页
    </RouterLink>
  </section>
</template>
