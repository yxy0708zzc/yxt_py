<script setup lang="ts">
import { ref } from 'vue'
import logoLight from '../assets/figma/brand-logo-light.png'

const legalNotice = ref('')
const developersOpen = ref(false)

function showLegal(label: string) {
  legalNotice.value = `${label}页面已预留，将在正式法律文本确认后上线。`
}
</script>

<template>
  <footer class="site-footer">
    <div class="site-footer__inner page-container">
      <div class="site-footer__brand">
        <RouterLink class="brand brand--inverse" to="/" aria-label="亿心通首页">
          <img :src="logoLight" alt="亿心通 Heartlink Community Lab" />
        </RouterLink>
        <p>
          AI 赋能基层治理，智能驱动共治。由高校科研团队出品，以政务级合规为前提构建社区治理智能体。
        </p>
      </div>
    </div>

    <div class="site-footer__legal page-container">
      <span class="site-footer__copyright">
        © 2026 亿心通 ·
        <button
          type="button"
          class="site-footer__team"
          :aria-expanded="developersOpen"
          @click="developersOpen = !developersOpen"
        >
          高校科研团队
        </button>
        出品
        <span class="site-footer__developers" :class="{ 'is-open': developersOpen }">
          网页开发者：吴琪嘉、廖韵涵、吴怡蓓、方杰、文博正、闻梓涵、万兆宁、谢骏希
        </span>
      </span>
      <nav aria-label="法律信息">
        <a href="#" @click.prevent="showLegal('隐私政策')">隐私政策</a>
        <a href="#" @click.prevent="showLegal('用户协议')">用户协议</a>
        <a href="#" @click.prevent="showLegal('免责声明')">免责声明</a>
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">京ICP备xxxxxx号</a>
      </nav>
    </div>
    <p v-if="legalNotice" class="site-footer__notice page-container" role="status">
      {{ legalNotice }}
    </p>
  </footer>
</template>
