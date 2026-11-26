<script setup lang="ts">
import {
  ArrowRight,
  BookOpen,
  ChartNoAxesCombined,
  ClipboardList,
  MessageCircle,
} from 'lucide-vue-next'

const features = [
  {
    no: '01',
    title: '智能对话',
    mode: '对话交流',
    visual: '智能对话演示',
    icon: MessageCircle,
    text: '用自然语言说出问题，亿心通像身边的同事一样即时回应，理解治理意图、理清需求。',
    points: ['自然语言交互，零学习成本', '7×24 随时可用', '对话内容可留存复盘'],
  },
  {
    no: '02',
    title: '深度分析',
    mode: '深度分析',
    visual: '深度分析视图',
    icon: ChartNoAxesCombined,
    text: '面对复杂议题，多维解构自动拆解问题，形成事实与目标全景视图，系统梳理关键关系。',
    points: ['多维度成因拆解', '风险与机会识别', '可导出分析结论'],
  },
  {
    no: '03',
    title: '方案定制',
    mode: '方案定制',
    visual: '案例定制工作台',
    icon: ClipboardList,
    text: '内置经审核的治理案例库，可根据用户输入的问题类型、场景特征与资源匹配，生成行动方案。',
    points: ['按地区、类型、场景多维匹配', '方案要点一键生成', '支持个人案例沉淀与复用'],
  },
  {
    no: '04',
    title: '知识问答',
    mode: '知识问答',
    visual: '知识问答引擎',
    icon: BookOpen,
    text: '权威政策与实践经验持续整理，提供可追溯的知识支持，让日常治理与专业成长同步发生。',
    points: ['权威知识源对齐', '引用可溯源', '持续更新维护'],
  },
]
</script>

<template>
  <div class="product-page">
    <header class="product-heading page-container">
      <p>PRODUCT</p>
      <h1>四大功能，读懂基层</h1>
      <span
        >每一项能力都源于真实治理场景，经过专业打磨，为基层工作者提供即时、可落地的智能支持。</span
      >
    </header>
    <section class="feature-list page-container" aria-label="产品核心功能">
      <article
        v-for="(feature, index) in features"
        :key="feature.no"
        class="feature"
        :class="{ 'feature--reverse': index % 2 === 1 }"
      >
        <div class="feature__visual">
          <component :is="feature.icon" :size="38" :stroke-width="1.35" aria-hidden="true" />
          <span>{{ feature.visual }}</span>
        </div>
        <div class="feature__copy">
          <span class="feature__no">{{ feature.no }}</span>
          <h2>{{ feature.title }}</h2>
          <p>{{ feature.text }}</p>
          <ul>
            <li v-for="point in feature.points" :key="point">{{ point }}</li>
          </ul>
          <RouterLink
            class="feature__button"
            :to="{
              path: '/chat',
              query: {
                mode: feature.mode,
                ...(feature.mode === '方案定制' ? { customize: '1' } : {}),
              },
            }"
            >立即体验 <ArrowRight :size="17"
          /></RouterLink>
        </div>
      </article>
    </section>
  </div>
</template>

<style scoped>
.product-page {
  background: #fff;
}
.product-heading {
  padding-block: 100px 72px;
  text-align: center;
}
.product-heading p {
  margin: 0 0 14px;
  color: var(--color-brand);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.product-heading h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: 42px;
  font-weight: 900;
}
.product-heading span {
  display: block;
  max-width: 680px;
  margin: 16px auto 0;
  color: var(--color-muted);
  font-size: 14px;
  line-height: 1.8;
}
.feature-list {
  padding-bottom: 110px;
}
.feature {
  display: grid;
  grid-template-columns: 1fr 1fr;
  align-items: center;
  gap: 76px;
  min-height: 420px;
}
.feature--reverse .feature__visual {
  grid-column: 2;
}
.feature--reverse .feature__copy {
  grid-column: 1;
  grid-row: 1;
}
.feature__visual {
  display: flex;
  min-height: 320px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  border-radius: 18px;
  color: #4c4850;
  background: #f7f7f9;
}
.feature__visual svg {
  color: var(--color-brand);
}
.feature__visual span {
  font-family: var(--serif);
  font-size: 16px;
}
.feature__copy {
  position: relative;
  padding: 32px 0;
}
.feature__no {
  display: block;
  margin-bottom: 2px;
  color: #dedede;
  font-family: Georgia, serif;
  font-size: 46px;
  line-height: 1;
}
.feature h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: 34px;
  font-weight: 900;
}
.feature__copy > p {
  max-width: 520px;
  margin: 18px 0 16px;
  color: var(--color-muted);
  font-size: 14px;
  line-height: 1.8;
}
.feature ul {
  display: grid;
  gap: 10px;
  margin: 0 0 24px;
  padding: 0;
  list-style: none;
}
.feature li {
  font-size: 14px;
}
.feature li::before {
  margin-right: 10px;
  color: var(--color-ink);
  content: '✓';
}
.feature__button {
  display: inline-flex;
  min-height: 48px;
  align-items: center;
  gap: 8px;
  padding: 0 30px;
  border-radius: 999px;
  color: #fff;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 8px 11px rgba(164, 0, 17, 0.28);
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
  transition: transform 150ms ease;
}
.feature__button:hover {
  transform: translateY(-2px);
}
@media (max-width: 800px) {
  .product-heading {
    padding-block: 70px 48px;
  }
  .product-heading h1 {
    font-size: 34px;
  }
  .feature {
    grid-template-columns: 1fr;
    gap: 18px;
    padding-block: 34px;
  }
  .feature--reverse .feature__visual,
  .feature--reverse .feature__copy {
    grid-column: auto;
    grid-row: auto;
  }
  .feature__visual {
    min-height: 250px;
  }
}
@media (max-width: 520px) {
  .product-heading h1 {
    font-size: 29px;
  }
  .feature h2 {
    font-size: 28px;
  }
  .feature__visual {
    min-height: 210px;
  }
}
</style>
