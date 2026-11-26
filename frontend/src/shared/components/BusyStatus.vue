<script setup lang="ts">
import mascot from '../assets/figma/offline-mascot.png'
import { refreshPage } from '../utils/pageRecovery'
defineProps<{ compact?: boolean }>()
</script>
<template>
  <section class="busy-status" :class="{ 'busy-status--compact': compact }" role="alert">
    <img :src="mascot" alt="粉色亿心通吉祥物" />
    <p>页面繁忙，请刷新后重试</p>
    <button type="button" @click="refreshPage">刷新页面</button>
  </section>
</template>
<style scoped>
.busy-status {
  min-height: 420px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 36px 20px;
  background: #fff;
  text-align: center;
}
.busy-status img {
  width: 220px;
  max-width: 75%;
  height: auto;
}
.busy-status p {
  margin: 0;
  color: #50454e;
  font-size: 16px;
  line-height: 1.7;
}
.busy-status button {
  border: 0;
  border-radius: 999px;
  background: var(--color-brand, #a5292b);
  color: #fff;
  font: inherit;
  padding: 12px 32px;
  cursor: pointer;
}
.busy-status button:hover {
  background: #811d19;
}
.busy-status--compact {
  min-height: 180px;
  padding: 18px;
  gap: 12px;
  background: transparent;
}
.busy-status--compact img {
  width: 115px;
}
.busy-status--compact p {
  font-size: 14px;
}
</style>
