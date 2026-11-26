<script setup lang="ts">
import emptyMascot from '../assets/figma/empty-mascot.png'
import BusyStatus from './BusyStatus.vue'

defineProps<{ loading?: boolean; error?: string; empty?: string; compact?: boolean }>()
defineEmits<{ retry: [] }>()
</script>
<template>
  <div
    v-if="loading || error || empty"
    class="state-panel"
    :class="{ compact }"
    :role="error ? 'alert' : 'status'"
    :aria-busy="loading"
  >
    <template v-if="loading"
      ><span class="spinner" aria-hidden="true"></span>
      <p>正在加载，请稍候…</p></template
    >
    <BusyStatus v-else-if="error" :compact="compact" />
    <template v-else
      ><img class="state-mascot" :src="emptyMascot" alt="暂无内容" />
      <p>{{ empty }}</p></template
    >
  </div>
</template>

<style scoped>
.state-panel {
  min-height: 320px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 15px;
  text-align: center;
  padding: 30px;
  color: #89868b;
  font-size: 13px;
}
.state-panel.compact {
  min-height: 172px;
  padding: 20px;
}
.state-panel h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
  color: #665660;
}
.state-panel p {
  margin: 0;
  line-height: 1.8;
}
.state-mascot {
  width: 210px;
  max-width: 78%;
  height: auto;
}
.state-panel.compact .state-mascot {
  width: 110px;
}
.spinner {
  width: 24px;
  height: 24px;
  border: 2px solid #ebdee3;
  border-top-color: #b51f2b;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
.button {
  min-height: 42px;
  padding: 11px 21px;
  border: 1px solid #dfdadd;
  border-radius: 24px;
  background: #fff;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
}
.button:hover {
  background: #fbf4f4;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none;
  }
}
</style>
