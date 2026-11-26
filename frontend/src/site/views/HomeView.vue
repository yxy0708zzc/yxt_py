<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  HeartHandshake,
  Leaf,
  Megaphone,
  ShieldCheck,
  UsersRound,
  Waves,
} from 'lucide-vue-next'
import analysisIcon from '../../shared/assets/figma/chat-mode-analysis.svg'
import dialogueIcon from '../../shared/assets/figma/chat-mode-dialogue.svg'
import knowledgeIcon from '../../shared/assets/figma/chat-mode-knowledge.svg'
import planIcon from '../../shared/assets/figma/chat-mode-plan.svg'
import galleryOne from '../../shared/assets/figma/gallery-01.jpg'
import galleryTwo from '../../shared/assets/figma/gallery-02.jpg'
import galleryThree from '../../shared/assets/figma/gallery-03.jpg'
import galleryFour from '../../shared/assets/figma/gallery-04.jpg'
import galleryFive from '../../shared/assets/figma/gallery-05.jpg'
import gallerySix from '../../shared/assets/figma/gallery-06.jpg'
import gallerySeven from '../../shared/assets/figma/gallery-07.jpg'
import { useAuthStore } from '../../shared/stores/auth'

const auth = useAuthStore()
const startDestination = computed(() =>
  auth.isLoggedIn ? '/chat' : { path: '/login', query: { redirect: '/chat' } },
)

const capabilities = [
  {
    index: '01',
    title: '智能对话',
    text: '围绕基层一线问题，给出即时回应与工作思路。',
    icon: dialogueIcon,
  },
  {
    index: '02',
    title: '深度分析',
    text: '从成因、影响与风险等维度拆解复杂问题。',
    icon: analysisIcon,
  },
  {
    index: '03',
    title: '案例定制',
    text: '结合输入场景，生成可执行、可调整的治理方案。',
    icon: planIcon,
  },
  {
    index: '04',
    title: '知识问答',
    text: '检索政策、办事流程、治理经验与专业知识。',
    icon: knowledgeIcon,
  },
]

const scenes = [
  { title: '矛盾调解', text: '邻里纠纷、物业争议等基层矛盾的沟通与化解。', icon: UsersRound },
  { title: '环境治理', text: '垃圾分类、噪音扰民与公共空间问题的协同处置。', icon: Leaf },
  { title: '政策落地', text: '帮助理解政策要点，梳理社区执行路径与注意事项。', icon: Megaphone },
  {
    title: '特殊群体关怀',
    text: '围绕老人、儿童与困难群体设计有温度的支持方案。',
    icon: HeartHandshake,
  },
  { title: '社区活动策划', text: '从主题、组织到复盘，形成完整的居民活动方案。', icon: Waves },
  { title: '安全防范', text: '识别日常风险，完善应急响应与社区协作机制。', icon: ShieldCheck },
]

type GalleryTile = {
  id: string
  src: string
  alt: string
  shape: 'wide' | 'tall'
  description: string
  date: string
}

const galleryItems = [
  {
    id: 'phone-view',
    src: galleryOne,
    alt: '用手机记录社区风景',
    shape: 'tall',
    description: '手机镜头记录下社区里的日常风景，也留住居民共同生活的温暖片段。',
    date: '2026年10月9日',
  },
  {
    id: 'sunset-bird',
    src: galleryTwo,
    alt: '暮色中的自然剪影',
    shape: 'wide',
    description: '暮色与水面相映成景，呈现人与自然和谐共处的社区一角。',
    date: '2026年10月9日',
  },
  {
    id: 'thoughtful-youth',
    src: galleryThree,
    alt: '坐在户外思考的青年',
    shape: 'tall',
    description: '青年参与者在交流间隙整理想法，为社区议题带来新的观察。',
    date: '2026年10月9日',
  },
  {
    id: 'snowy-owl',
    src: galleryFour,
    alt: '林间的雪鸮',
    shape: 'wide',
    description: '安静凝望的雪鸮提醒我们，在治理实践中也要关照身边的自然环境。',
    date: '2026年10月9日',
  },
  {
    id: 'cactus',
    src: galleryFive,
    alt: '阳光下的仙人掌',
    shape: 'wide',
    description: '阳光落在蓬勃生长的植物上，象征社区持续生长的生命力。',
    date: '2026年10月9日',
  },
  {
    id: 'forest-couple',
    src: gallerySix,
    alt: '林间相伴的人们',
    shape: 'tall',
    description: '相伴而行的人们构成社区最朴素的连接，也让共同生活更有温度。',
    date: '2026年10月9日',
  },
  {
    id: 'polar-bear',
    src: gallerySeven,
    alt: '水中舒展的北极熊',
    shape: 'wide',
    description: '水中舒展的身影传递自然保护理念，回应绿色社区的共同愿景。',
    date: '2026年10月9日',
  },
] satisfies GalleryTile[]

const galleryById = Object.fromEntries(galleryItems.map((item) => [item.id, item])) as Record<
  string,
  GalleryTile
>

const galleryColumns: GalleryTile[][] = [
  [galleryById['sunset-bird'], galleryById['phone-view'], galleryById['polar-bear']],
  [galleryById['phone-view'], galleryById['cactus'], galleryById['snowy-owl']],
  [galleryById['snowy-owl'], galleryById['sunset-bird'], galleryById['forest-couple']],
  [galleryById['polar-bear'], galleryById['thoughtful-youth'], galleryById['cactus']],
  [galleryById['forest-couple'], galleryById['sunset-bird'], galleryById['snowy-owl']],
]

const selectedGalleryImage = ref<GalleryTile | null>(null)
const selectedGalleryIndex = computed(() =>
  selectedGalleryImage.value
    ? galleryItems.findIndex((item) => item.id === selectedGalleryImage.value?.id)
    : -1,
)

function openGalleryImage(image: GalleryTile) {
  selectedGalleryImage.value = image
}

function closeGalleryImage() {
  selectedGalleryImage.value = null
}

function stepGallery(direction: -1 | 1) {
  const index = selectedGalleryIndex.value
  if (index < 0) return
  selectedGalleryImage.value =
    galleryItems[(index + direction + galleryItems.length) % galleryItems.length]
}

function handleGalleryKeydown(event: KeyboardEvent) {
  if (!selectedGalleryImage.value) return
  if (event.key === 'Escape') closeGalleryImage()
  if (event.key === 'ArrowLeft') stepGallery(-1)
  if (event.key === 'ArrowRight') stepGallery(1)
}

watch(selectedGalleryImage, (image) => {
  document.body.classList.toggle('gallery-modal-open', Boolean(image))
})

// 首页整屏分页：滚动时整页吸附，内容逐页浮现
const homeSlides = [
  { id: 'hero', label: '概览' },
  { id: 'capability', label: '能力' },
  { id: 'scene', label: '场景' },
  { id: 'gallery', label: '瞬间' },
  { id: 'cta', label: '开始' },
]
const activeSlide = ref(0)
let slideObserver: IntersectionObserver | undefined

function goSlide(index: number) {
  const container = document.querySelector('.home-page')
  const target = document.querySelectorAll<HTMLElement>('.home-slide')[index]
  if (!container || !target) return
  container.scrollTo({ top: target.offsetTop, behavior: 'smooth' })
}

// 滚轮/键盘：一下翻一整屏，而不是慢慢滚
let wheelLock = false
let settleTimer = 0
let lastWheelAt = 0
let cooldownUntil = 0
function homeContainer() {
  return document.querySelector<HTMLElement>('.home-page')
}
function currentSlideIndex(container: HTMLElement) {
  const pageHeight = Math.max(container.clientHeight, 1)
  return Math.max(0, Math.min(homeSlides.length - 1, Math.round(container.scrollTop / pageHeight)))
}
function stepSlide(direction: -1 | 1) {
  const container = homeContainer()
  if (!container) return
  const pageHeight = Math.max(container.clientHeight, 1)
  // 以真实滚动位置为准，避免状态与画面不同步时翻错方向或翻不动
  const current = currentSlideIndex(container)
  const next = current + direction
  if (next < 0 || next >= homeSlides.length) return
  const now = performance.now()
  if (now < cooldownUntil) return
  cooldownUntil = now + 620
  wheelLock = true
  activeSlide.value = next
  container.scrollTo({ top: next * pageHeight, behavior: 'smooth' })
  window.setTimeout(() => {
    wheelLock = false
    const el = homeContainer()
    if (el) activeSlide.value = currentSlideIndex(el)
  }, 640)
}
// 任何滚动停下后，都对齐到最近的一页，不留中间状态
function settleSlide() {
  const container = homeContainer()
  if (!container || window.matchMedia('(max-width: 900px)').matches) return
  const pageHeight = container.clientHeight
  if (pageHeight <= 0) return
  const index = currentSlideIndex(container)
  const target = index * pageHeight
  activeSlide.value = index
  if (Math.abs(container.scrollTop - target) > 2) {
    wheelLock = true
    container.scrollTo({ top: target, behavior: 'smooth' })
    window.setTimeout(() => {
      wheelLock = false
    }, 460)
  }
}
function onHomeScroll() {
  if (wheelLock) return
  window.clearTimeout(settleTimer)
  settleTimer = window.setTimeout(settleSlide, 170)
}
function onHomeWheel(event: Event) {
  const wheel = event as WheelEvent
  if (selectedGalleryImage.value) return
  if (window.matchMedia('(max-width: 900px)').matches) return
  if (Math.abs(wheel.deltaY) < 4) return
  // 页内独立可滚动区域放行
  if ((wheel.target as HTMLElement | null)?.closest('[data-scrollable]')) return
  wheel.preventDefault()
  // 同一次滚动手势只翻一页（Edge 一次滚动会连发多个 wheel 事件）
  const now = performance.now()
  const isNewGesture = now - lastWheelAt > 260
  lastWheelAt = now
  if (!isNewGesture) return
  stepSlide(wheel.deltaY > 0 ? 1 : -1)
}
function onHomeKeydown(event: KeyboardEvent) {
  if (selectedGalleryImage.value) return
  if (window.matchMedia('(max-width: 900px)').matches) return
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  if (['ArrowDown', 'PageDown'].includes(event.key)) {
    event.preventDefault()
    stepSlide(1)
  } else if (['ArrowUp', 'PageUp'].includes(event.key)) {
    event.preventDefault()
    stepSlide(-1)
  } else if (event.key === 'Home') {
    event.preventDefault()
    goSlide(0)
  } else if (event.key === 'End') {
    event.preventDefault()
    goSlide(homeSlides.length - 1)
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGalleryKeydown)
  window.addEventListener('keydown', onHomeKeydown)
  window.addEventListener('wheel', onHomeWheel, { passive: false })
  document.querySelector('.home-page')?.addEventListener('scroll', onHomeScroll, {
    passive: true,
  })
  const slides = document.querySelectorAll<HTMLElement>('.home-slide')
  if ('IntersectionObserver' in window) {
    slideObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          const el = entry.target as HTMLElement
          el.classList.add('is-visible')
          if (wheelLock) return
          const index = Number(el.dataset.slideIndex)
          if (!Number.isNaN(index)) activeSlide.value = index
        })
      },
      { threshold: 0.4, root: document.querySelector('.home-page') },
    )
    slides.forEach((slide) => slideObserver?.observe(slide))
  } else {
    slides.forEach((slide) => slide.classList.add('is-visible'))
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGalleryKeydown)
  window.removeEventListener('keydown', onHomeKeydown)
  window.removeEventListener('wheel', onHomeWheel)
  document.querySelector('.home-page')?.removeEventListener('scroll', onHomeScroll)
  window.clearTimeout(settleTimer)
  document.body.classList.remove('gallery-modal-open')
  slideObserver?.disconnect()
})
</script>

<template>
  <div class="home-page">
    <nav class="home-dots" aria-label="首页分页导航">
      <button
        v-for="(slide, index) in homeSlides"
        :key="slide.id"
        type="button"
        class="home-dot"
        :class="{ 'is-active': activeSlide === index }"
        :aria-label="`前往${slide.label}`"
        :aria-current="activeSlide === index ? 'true' : undefined"
        @click="goSlide(index)"
      >
        <span class="home-dot__label">{{ slide.label }}</span>
      </button>
    </nav>
    <section class="hero home-slide" data-slide-index="0" aria-labelledby="home-title">
      <div class="hero__glow" aria-hidden="true"></div>
      <div class="hero__inner page-container">
        <div class="hero__copy">
          <h1 id="home-title">亿心相通，同心慧治</h1>
          <p>
            亿心通由高校科研团队出品，聚焦基层治理一线真实需求，以政务级合规为前提，构建可复用、可参考、可信赖的社区治理智能体。说出你遇到的难题，我们帮你找到解法。
          </p>
          <div class="hero__actions">
            <RouterLink class="pill-button pill-button--primary" :to="startDestination"
              >开始使用 <ArrowRight :size="17"
            /></RouterLink>
            <RouterLink class="pill-button pill-button--outline" to="/cases"
              >看看真实案例</RouterLink
            >
          </div>
        </div>
        <div class="hero-card" aria-label="社区问题处理能力示例">
          <p>ABILITY</p>
          <h2>社区问题，一句话搞定</h2>
          <div class="hero-card__item">
            <span><img :src="dialogueIcon" alt="" /></span>
            <div><strong>矛盾调解</strong><small>输入冲突场景，生成沟通与调解路径</small></div>
          </div>
          <div class="hero-card__item">
            <span><img :src="analysisIcon" alt="" /></span>
            <div><strong>方案分析</strong><small>梳理关键矛盾，识别风险与优先级</small></div>
          </div>
          <div class="hero-card__item">
            <span><img :src="planIcon" alt="" /></span>
            <div><strong>案例沉淀</strong><small>固化经验，便于共享、复盘与复用</small></div>
          </div>
        </div>
      </div>
    </section>

    <section
      class="capability-section page-container home-slide"
      data-slide-index="1"
      aria-labelledby="capability-title"
    >
      <header class="home-heading">
        <p>PRODUCT</p>
        <h2 id="capability-title">四大能力，读懂基层</h2>
        <span>围绕社区治理难题，提供即时响应、深度分析与可落地的行动支持。</span>
      </header>
      <div class="capability-grid">
        <article v-for="item in capabilities" :key="item.index" class="capability-card">
          <span class="capability-card__icon"><img :src="item.icon" alt="" /></span
          ><span class="capability-card__index">{{ item.index }}</span>
          <h3>{{ item.title }}</h3>
          <p>{{ item.text }}</p>
        </article>
      </div>
    </section>

    <section class="scene-section home-slide" data-slide-index="2">
      <div class="page-container">
        <header class="home-heading">
          <p>SCENE</p>
          <h2>20+ 场景，覆盖日常社区治理</h2>
          <span>从矛盾调解到安全防范，为高频基层治理场景提供专业支持。</span>
        </header>
        <div class="scene-grid">
          <article v-for="scene in scenes" :key="scene.title" class="scene-card">
            <span><component :is="scene.icon" :size="20" :stroke-width="1.7" /></span>
            <div>
              <h3>{{ scene.title }}</h3>
              <p>{{ scene.text }}</p>
            </div>
          </article>
        </div>
      </div>
    </section>

    <section class="gallery-section home-slide" data-slide-index="3" aria-labelledby="gallery-title">
      <header class="home-heading page-container">
        <p>GALLERY</p>
        <h2 id="gallery-title">精彩瞬间</h2>
      </header>
      <div
        class="gallery-stream"
        :class="{ 'is-paused': selectedGalleryImage }"
        aria-label="自动滚动的精彩瞬间图片墙；悬停可暂停，点击图片可锁定放大"
      >
        <div
          v-for="(column, columnIndex) in galleryColumns"
          :key="columnIndex"
          class="gallery-column"
        >
          <div
            class="gallery-column__track"
            :class="
              columnIndex % 2 === 0 ? 'gallery-column__track--down' : 'gallery-column__track--up'
            "
          >
            <div
              v-for="setIndex in 2"
              :key="setIndex"
              class="gallery-column__set"
              :aria-hidden="setIndex === 2"
            >
              <button
                v-for="image in column"
                :key="`${setIndex}-${image.id}`"
                type="button"
                class="gallery-tile"
                :class="`gallery-tile--${image.shape}`"
                :aria-label="`${image.alt}，点击查看图片简介`"
                :tabindex="setIndex === 2 ? -1 : 0"
                @click="openGalleryImage(image)"
              >
                <img :src="image.src" :alt="setIndex === 1 ? image.alt : ''" loading="lazy" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <Teleport to="body">
      <div
        v-if="selectedGalleryImage"
        class="gallery-viewer"
        role="dialog"
        aria-modal="true"
        :aria-label="selectedGalleryImage.alt"
        @click.self="closeGalleryImage"
      >
        <button
          class="gallery-viewer__arrow gallery-viewer__arrow--left"
          type="button"
          aria-label="查看上一张图片"
          @click="stepGallery(-1)"
        >
          <ChevronLeft :size="46" :stroke-width="1.2" />
        </button>
        <article class="gallery-viewer__card">
          <button
            class="gallery-viewer__close"
            type="button"
            aria-label="关闭图片查看"
            @click="closeGalleryImage"
          >
            ×
          </button>
          <div
            class="gallery-viewer__media"
            :class="`gallery-viewer__media--${selectedGalleryImage.shape}`"
          >
            <img :src="selectedGalleryImage.src" :alt="selectedGalleryImage.alt" />
          </div>
          <div class="gallery-viewer__caption">
            <strong>{{ selectedGalleryImage.alt }}</strong>
            <p>{{ selectedGalleryImage.description }}</p>
            <time>时间：{{ selectedGalleryImage.date }}</time>
          </div>
        </article>
        <button
          class="gallery-viewer__arrow gallery-viewer__arrow--right"
          type="button"
          aria-label="查看下一张图片"
          @click="stepGallery(1)"
        >
          <ChevronRight :size="46" :stroke-width="1.2" />
        </button>
      </div>
    </Teleport>

    <section
      class="home-cta-slide home-slide"
      data-slide-index="4"
      aria-labelledby="home-cta-title"
    >
      <div class="home-cta page-container">
        <h2 id="home-cta-title">把一线经验，变成可复用的方法</h2>
        <p>立即体验亿心通，把分散的治理知识转化为清晰、可靠、可执行的行动方案。</p>
        <RouterLink class="pill-button pill-button--light" :to="startDestination"
          >开始使用 <ArrowRight :size="17"
        /></RouterLink>
      </div>
      <p class="home-legal">
        亿心通 · 高校科研团队出品 · 京ICP备xxxxxx号 · 当前为演示环境，数据均为虚构
      </p>
    </section>
  </div>
</template>

<style scoped>
.home-page {
  position: relative;
  flex: 1 1 auto;
  height: calc(100vh - var(--header-height));
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  background: #fff;
  scrollbar-width: none;
}
.home-page::-webkit-scrollbar {
  width: 0;
  height: 0;
}
@supports (height: 100dvh) {
  .home-page {
    height: calc(100dvh - var(--header-height));
  }
}
.home-slide {
  display: flex;
  min-height: 100%;
  flex-direction: column;
  justify-content: center;
}
.home-slide > *:not(.hero__glow):not(.gallery-stream) {
  opacity: 0;
  transform: translateY(26px);
}
.home-slide.is-visible > *:not(.hero__glow):not(.gallery-stream) {
  animation: home-slide-in 0.68s cubic-bezier(0.22, 0.85, 0.25, 1) forwards;
}
@keyframes home-slide-in {
  to {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .home-slide > *:not(.hero__glow):not(.gallery-stream) {
    opacity: 1;
    transform: none;
    animation: none;
  }
  .home-page {
    height: calc(100dvh - var(--header-height));
  }
}
/* 右侧分页圆点 */
.home-dots {
  position: fixed;
  z-index: 40;
  top: 50%;
  right: 22px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 14px;
  transform: translateY(-50%);
}
.home-dot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.home-dot::before {
  content: '';
  display: block;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #d9d3d6;
  transition:
    background 0.24s ease,
    width 0.24s ease,
    height 0.24s ease;
}
.home-dot:hover::before {
  background: #b9adb2;
}
.home-dot.is-active::before {
  width: 8px;
  height: 26px;
  background: var(--color-brand);
}
.home-dot__label {
  font-size: 10px;
  color: #918890;
  opacity: 0;
  transform: translateX(6px);
  transition:
    opacity 0.24s ease,
    transform 0.24s ease;
}
.home-dot:hover .home-dot__label,
.home-dot.is-active .home-dot__label {
  opacity: 1;
  transform: none;
}
.hero {
  position: relative;
  min-height: calc(100vh - var(--header-height));
  min-height: calc(100dvh - var(--header-height));
  overflow: hidden;
  background: repeating-linear-gradient(90deg, #fff 0 58px, #fbf8fa 58px 116px);
}
.hero__glow {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 360px 520px at 70% 43%, rgba(229, 10, 108, 0.42), transparent 68%),
    radial-gradient(ellipse 120px 250px at 13% 72%, rgba(231, 20, 102, 0.28), transparent 70%);
  filter: blur(4px);
}
.hero__inner {
  position: relative;
  display: grid;
  min-height: calc(100vh - var(--header-height));
  min-height: calc(100dvh - var(--header-height));
  grid-template-columns: 1.05fr 0.95fr;
  align-items: center;
  gap: 90px;
  padding-block: 56px;
}
.hero__copy {
  max-width: 620px;
}
.hero h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: clamp(42px, 4vw, 58px);
  font-weight: 900;
  letter-spacing: 0.04em;
}
.hero__copy > p {
  margin: 30px 0 0;
  color: #4e4a51;
  font-size: 18px;
  line-height: 30px;
}
.hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  margin-top: 34px;
}
.pill-button {
  display: inline-flex;
  min-height: 48px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 30px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 16px;
  font-weight: 600;
  text-decoration: none;
  transition:
    transform 150ms ease,
    box-shadow 150ms ease;
}
.pill-button:hover {
  transform: translateY(-2px);
}
.pill-button--primary {
  color: #fff;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 8px 11px rgba(164, 0, 17, 0.28);
}
.pill-button--outline {
  border-color: var(--color-brand);
  color: var(--color-brand);
  background: rgba(255, 255, 255, 0.76);
}
.hero-card {
  justify-self: end;
  width: min(100%, 460px);
  padding: 36px 40px 30px;
  border-radius: 20px;
  background: rgba(255, 255, 255, 0.96);
  box-shadow: 0 15px 36px rgba(70, 15, 35, 0.18);
}
.hero-card > p,
.home-heading > p {
  margin: 0 0 8px;
  color: var(--color-brand);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.hero-card h2 {
  margin: 0 0 20px;
  font-family: var(--serif);
  font-size: 26px;
}
.hero-card__item {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 0;
  border-top: 1px solid #eee8ea;
}
.hero-card__item > span {
  display: grid;
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  place-items: center;
  border-radius: 8px;
  background: #faebed;
}
.hero-card__item img {
  width: 20px;
  height: 20px;
}
.hero-card__item div {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.hero-card__item strong {
  font-size: 16px;
}
.hero-card__item small {
  color: var(--color-muted);
  font-size: 12px;
}
.capability-section {
  padding-block: 72px 84px;
}
.home-heading {
  text-align: center;
}
.home-heading h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: 36px;
  font-weight: 900;
}
.home-heading > span {
  display: block;
  margin-top: 13px;
  color: var(--color-muted);
  font-size: 14px;
}
.capability-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 20px;
  margin-top: 50px;
}
.capability-card {
  position: relative;
  min-height: 210px;
  padding: 28px 26px;
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: #fff;
}
.capability-card__icon {
  display: grid;
  width: 46px;
  height: 46px;
  place-items: center;
  border-radius: 8px;
  background: linear-gradient(135deg, #a40011, #c81623);
  box-shadow: 0 8px 14px rgba(164, 0, 17, 0.2);
}
.capability-card__icon img {
  width: 22px;
  height: 22px;
  filter: brightness(0) invert(1);
}
.capability-card__index {
  position: absolute;
  top: 24px;
  right: 24px;
  color: #dedede;
  font-family: Georgia, serif;
  font-size: 42px;
}
.capability-card h3 {
  margin: 24px 0 9px;
  font-family: var(--serif);
  font-size: 19px;
}
.capability-card p {
  margin: 0;
  color: var(--color-muted);
  font-size: 13px;
  line-height: 1.7;
}
.scene-section {
  padding-block: 64px 72px;
  background: #f7f7f9;
}
.scene-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 20px;
  margin-top: 45px;
}
.scene-card {
  display: flex;
  min-height: 116px;
  align-items: flex-start;
  gap: 18px;
  padding: 23px 25px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: #fff;
}
.scene-card > span {
  display: grid;
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  place-items: center;
  border-radius: 8px;
  color: var(--color-brand);
  background: #faebed;
}
.scene-card h3 {
  margin: 0 0 7px;
  font-family: var(--serif);
  font-size: 16px;
}
.scene-card p {
  margin: 0;
  color: var(--color-muted);
  font-size: 12px;
  line-height: 1.65;
}
.gallery-section {
  justify-content: flex-start;
  padding-top: 58px;
  padding-bottom: 40px;
}
.gallery-stream {
  --gallery-gap: 10px;
  display: grid;
  height: 550px;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: var(--gallery-gap);
  margin-top: 34px;
  overflow: hidden;
  isolation: isolate;
}
.gallery-column {
  position: relative;
  min-width: 0;
}
.gallery-column__track {
  display: flex;
  flex-direction: column;
  will-change: transform;
}
.gallery-column__track--up {
  animation: gallery-scroll-up 48s linear infinite;
}
.gallery-column__track--down {
  transform: translateY(-50%);
  animation: gallery-scroll-down 48s linear infinite;
}
.gallery-column__set {
  display: flex;
  flex-direction: column;
  gap: var(--gallery-gap);
  padding-bottom: var(--gallery-gap);
}
.gallery-tile {
  position: relative;
  z-index: 0;
  display: block;
  width: 100%;
  flex: 0 0 auto;
  padding: 0;
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: 10px;
  background: #eee;
  cursor: zoom-in;
  transform: translateZ(0) scale(1);
  transition:
    transform 220ms cubic-bezier(0.2, 0.75, 0.25, 1),
    border-radius 220ms ease,
    box-shadow 220ms ease;
}
.gallery-tile--wide {
  aspect-ratio: 16 / 9;
}
.gallery-tile--tall {
  aspect-ratio: 320 / 569;
}
.gallery-tile img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}
.gallery-stream:has(.gallery-tile:hover) .gallery-column__track,
.gallery-stream:has(.gallery-tile:focus-visible) .gallery-column__track,
.gallery-stream.is-paused .gallery-column__track {
  animation-play-state: paused;
}
.gallery-column:has(.gallery-tile:hover),
.gallery-column:has(.gallery-tile:focus-visible),
.gallery-column:has(.gallery-tile:focus-visible) {
  z-index: 5;
}
.gallery-tile:hover,
.gallery-tile:focus-visible {
  z-index: 2;
  border-color: rgba(255, 255, 255, 0.2);
  border-radius: 20px;
  outline: none;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
  cursor: zoom-out;
  transform: translateZ(0) scale(1.2);
}
.gallery-viewer {
  position: fixed;
  z-index: 120;
  inset: 0;
  display: grid;
  grid-template-columns: minmax(52px, 1fr) minmax(0, 1100px) minmax(52px, 1fr);
  align-items: center;
  padding: 48px 3vw;
  background: rgba(28, 26, 31, 0.42);
  backdrop-filter: blur(9px);
}
.gallery-viewer__card {
  position: relative;
  display: flex;
  max-height: calc(100vh - 96px);
  min-height: 520px;
  flex-direction: column;
  padding: 28px 28px 26px;
  border-radius: 28px;
  background: #fff;
  box-shadow: 0 26px 80px rgba(22, 18, 20, 0.26);
}
.gallery-viewer__close {
  position: absolute;
  z-index: 2;
  top: 12px;
  right: 14px;
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: #17151a;
  background: #fff;
  cursor: pointer;
  font-size: 25px;
  line-height: 1;
}
.gallery-viewer__close:hover {
  background: #f1eff0;
}
.gallery-viewer__media {
  display: grid;
  min-height: 0;
  flex: 1;
  place-items: center;
  overflow: hidden;
  border-radius: 20px;
  background: #f6f5f6;
}
.gallery-viewer__media img {
  display: block;
  width: 100%;
  height: 100%;
  max-height: min(590px, calc(100vh - 280px));
  object-fit: contain;
}
.gallery-viewer__media--wide img {
  object-fit: cover;
}
.gallery-viewer__caption {
  padding: 22px 8px 0;
}
.gallery-viewer__caption strong {
  display: block;
  font-family: var(--serif);
  font-size: 17px;
}
.gallery-viewer__caption p {
  margin: 7px 0 8px;
  color: #4e494c;
  font-size: 14px;
  line-height: 1.7;
}
.gallery-viewer__caption time {
  color: #8d888a;
  font-size: 12px;
}
.gallery-viewer__arrow {
  display: grid;
  width: 66px;
  height: 82px;
  place-items: center;
  border: 0;
  border-radius: 14px;
  color: #fff;
  background: transparent;
  cursor: pointer;
}
.gallery-viewer__arrow:hover {
  background: rgba(255, 255, 255, 0.14);
}
.gallery-viewer__arrow--left {
  justify-self: end;
}
.gallery-viewer__arrow--right {
  justify-self: start;
}
.gallery-tile:focus-visible {
  box-shadow:
    0 4px 12px rgba(0, 0, 0, 0.28),
    0 0 0 3px rgba(200, 22, 35, 0.72);
}
@keyframes gallery-scroll-up {
  from {
    transform: translateY(0);
  }
  to {
    transform: translateY(-50%);
  }
}
@keyframes gallery-scroll-down {
  from {
    transform: translateY(-50%);
  }
  to {
    transform: translateY(0);
  }
}
.home-cta {
  display: flex;
  min-height: 300px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  margin-block: 0;
  border-radius: 18px;
  color: #fff;
  background: linear-gradient(135deg, #b80719, #c70d20);
  text-align: center;
}
.home-cta-slide {
  gap: 22px;
  padding-block: 40px;
}
.home-legal {
  margin: 0;
  text-align: center;
  font-size: 11px;
  color: #a49aa0;
}
.home-cta h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: 34px;
}
.home-cta p {
  max-width: 700px;
  margin: 16px auto 28px;
  color: rgba(255, 255, 255, 0.78);
  font-size: 14px;
}
.pill-button--light {
  min-height: 44px;
  color: #fff;
  background: rgba(255, 255, 255, 0.18);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.35);
}
@media (max-width: 900px) {
  .home-page {
    height: auto;
    overflow: visible;
  }
  .home-dots {
    display: none;
  }
  .home-slide {
    justify-content: flex-start;
    min-height: 0;
  }
  .home-slide > *:not(.hero__glow):not(.gallery-stream) {
    opacity: 1;
    transform: none;
    animation: none;
  }
  .hero__inner {
    grid-template-columns: 1fr;
    gap: 36px;
    padding-block: 72px;
  }
  .hero-card {
    justify-self: start;
  }
  .capability-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .scene-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .gallery-stream {
    height: 440px;
    grid-template-columns: repeat(3, 1fr);
  }
  .gallery-column:nth-child(n + 4) {
    display: none;
  }
}
@media (max-width: 560px) {
  .hero {
    min-height: auto;
  }
  .hero__inner {
    min-height: auto;
    padding-block: 54px;
  }
  .hero h1 {
    font-size: 38px;
    line-height: 1.35;
  }
  .hero__copy > p {
    margin-top: 22px;
    font-size: 16px;
    line-height: 1.8;
  }
  .hero__actions {
    gap: 12px;
  }
  .pill-button {
    width: 100%;
  }
  .hero-card {
    padding: 27px 24px 20px;
  }
  .capability-section,
  .scene-section {
    padding-block: 64px;
  }
  .home-heading h2 {
    font-size: 28px;
  }
  .capability-grid,
  .scene-grid {
    grid-template-columns: 1fr;
    gap: 14px;
    margin-top: 34px;
  }
  .gallery-stream {
    height: 480px;
    grid-template-columns: repeat(2, 1fr);
  }
  .gallery-column:nth-child(n + 3) {
    display: none;
  }
  .gallery-viewer {
    grid-template-columns: 42px minmax(0, 1fr) 42px;
    padding: 24px 4px;
  }
  .gallery-viewer__card {
    min-height: 0;
    padding: 18px;
    border-radius: 20px;
  }
  .gallery-viewer__media img {
    max-height: 58vh;
  }
  .gallery-viewer__arrow {
    width: 42px;
  }
  .home-cta {
    width: calc(100% - 32px);
    min-height: 280px;
    margin-block: 56px;
    padding: 32px 22px;
  }
  .home-cta h2 {
    font-size: 27px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .gallery-column__track {
    animation: none;
    transform: translateY(0);
  }
  .gallery-tile {
    transition: none;
  }
}
</style>
