<script setup lang="ts">
import { BookOpenCheck, Lightbulb, MessageSquare, ShieldCheck } from 'lucide-vue-next'

const strengths = [
  {
    title: '交叉创新团队',
    text: '社会学、社会工作、数据科学、人工智能交叉团队一体化研发，持续迭代治理知识。',
    icon: MessageSquare,
  },
  {
    title: '专家学者指导',
    text: '多位中国人民大学专家学者以学术身份参与方法论证与质量把关。',
    icon: BookOpenCheck,
  },
  {
    title: '安全合规体系',
    text: '数据分级、敏感信息脱敏与全程留痕，满足政务场景安全要求。',
    icon: ShieldCheck,
  },
  {
    title: '实践验证',
    text: '已在多省市街道试点，平均处置周期与群众满意度显著改善。',
    icon: Lightbulb,
  },
]
</script>

<template>
  <div class="about-page">
    <section class="about-intro page-container">
      <p>ABOUT US</p>
      <h1>亿心相通，同心慧治</h1>
      <div>
        亿心通团队是一支依托中国人民大学组建的交叉创新团队，由社会学院、信息学院、高瓴人工智能学院及国家治理大数据和人工智能创新平台共同支撑，汇聚社会学、社会工作、人工智能、数据科学、公共管理等多学科力量。团队秉持“亿心相通，同心慧治”的理念，扎根基层、回应关切，致力于打造让基层信赖、让人民受益的治理智能体。
      </div>
    </section>
    <section class="team page-container" aria-labelledby="team-title">
      <header>
        <p>TEAM</p>
        <h2 id="team-title">把学术严谨带进一线</h2>
      </header>
      <div class="strength-grid">
        <article v-for="item in strengths" :key="item.title">
          <span><component :is="item.icon" :size="22" :stroke-width="1.7" /></span>
          <h3>{{ item.title }}</h3>
          <p>{{ item.text }}</p>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.about-page {
  min-height: 880px;
  background: #fff;
}
.about-intro {
  padding-top: 90px;
  text-align: center;
}
.about-intro > p,
.team header p {
  margin: 0 0 12px;
  color: var(--color-brand);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.about-intro h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: 42px;
  font-weight: 900;
}
.about-intro > div {
  margin: 54px 0 0;
  color: #4d4950;
  font-size: 16px;
  line-height: 2.05;
  text-align: left;
}
.team {
  padding-block: 112px 125px;
}
.team header {
  text-align: center;
}
.team h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: 38px;
  font-weight: 900;
}
.strength-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 20px;
  margin-top: 52px;
}
.strength-grid article {
  min-height: 230px;
  padding: 30px 28px;
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: #fff;
}
.strength-grid article > span {
  display: grid;
  width: 54px;
  height: 54px;
  place-items: center;
  border-radius: 10px;
  color: #fff;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 8px 13px rgba(164, 0, 17, 0.22);
}
.strength-grid h3 {
  margin: 24px 0 10px;
  font-family: var(--serif);
  font-size: 18px;
}
.strength-grid p {
  margin: 0;
  color: var(--color-muted);
  font-size: 14px;
  line-height: 1.75;
}
@media (max-width: 900px) {
  .strength-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
@media (max-width: 560px) {
  .about-intro {
    padding-top: 64px;
  }
  .about-intro h1 {
    font-size: 32px;
  }
  .about-intro > div {
    margin-top: 36px;
    font-size: 15px;
  }
  .team {
    padding-block: 80px;
  }
  .team h2 {
    font-size: 30px;
  }
  .strength-grid {
    grid-template-columns: 1fr;
  }
}
</style>
