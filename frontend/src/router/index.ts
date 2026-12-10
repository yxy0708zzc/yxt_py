import { createRouter, createWebHistory } from 'vue-router'
import { isPublicPath } from '../shared/config/navigation'
import { useAuthStore } from '../shared/stores/auth'
import { showBusyPage } from '../shared/utils/pageRecovery'
import { completedStepDestination, rememberPageLocation } from '../shared/utils/navigationFlow'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  // 仅查询参数变化（如切换地区）时保持当前滚动位置，避免页面被弹回顶部
  scrollBehavior: (to, from, savedPosition) => {
    if (savedPosition) return savedPosition
    if (to.path === from.path) return false
    return { top: 0 }
  },
  routes: [
    {
      path: '/register',
      name: 'register',
      component: () => import('../app/views/QualificationView.vue'),
      meta: { title: '申请使用', authPage: true },
    },
    {
      path: '/',
      name: 'home',
      component: () => import('../site/views/HomeView.vue'),
      meta: { title: '首页', immersive: true },
    },
    {
      path: '/products',
      name: 'products',
      component: () => import('../site/views/ProductView.vue'),
      meta: { title: '产品' },
    },
    {
      // 历史链接兼容：对话与组织架构已收归工作区
      path: '/chat',
      redirect: '/workspace/chat',
    },    {
      path: '/community',
      name: 'community',
      component: () => import('../site/views/CommunityView.vue'),
      meta: { title: '社区' },
    },
    {
      path: '/community/stories/:id',
      name: 'community-story',
      component: () => import('../site/community/StoryPage.vue'),
      meta: { title: '治理故事' },
    },
    {
      path: '/cases',
      name: 'cases',
      component: () => import('../site/views/CasesView.vue'),
      meta: { title: '案例库' },
    },
    {
      // 上传已并入工作区：保留旧链接重定向（案例浏览仍留在公开站点）
      path: '/cases/upload',
      redirect: (to) => ({ path: '/workspace/cases/upload', query: to.query }),
    },
    {
      path: '/cases/:id',
      name: 'case-detail',
      component: () => import('../site/views/CaseDetailView.vue'),
      meta: { title: '案例详情' },
    },
    {
      path: '/about',
      name: 'about',
      component: () => import('../site/views/AboutView.vue'),
      meta: { title: '关于我们' },
    },
    {
      path: '/contact',
      name: 'contact',
      component: () => import('../site/views/ContactView.vue'),
      meta: { title: '联系我们' },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('../site/views/LoginView.vue'),
      meta: { title: '登录', authPage: true },
    },
    {
      path: '/login/account',
      name: 'login-account',
      component: () => import('../site/views/LoginView.vue'),
      meta: { title: '账号登录', authPage: true },
    },
    {
      path: '/login/recover-username',
      name: 'login-recover-name',
      component: () => import('../site/views/LoginView.vue'),
      meta: { title: '找回登录名', authPage: true },
    },
    {
      path: '/login/recover-password',
      name: 'login-recover-password',
      component: () => import('../site/views/LoginView.vue'),
      meta: { title: '找回密码', authPage: true },
    },
    {
      path: '/login/recover-password/verify',
      name: 'login-recover-verify',
      component: () => import('../site/views/LoginView.vue'),
      meta: { title: '验证身份', authPage: true },
    },
    {
      path: '/login/recover-password/reset',
      name: 'login-recover-reset',
      component: () => import('../site/views/LoginView.vue'),
      meta: { title: '密码重置', authPage: true },
    },
    {
      path: '/access-required',
      name: 'access-required',
      component: () => import('../site/views/AccessRequiredView.vue'),
      meta: { title: '申请使用' },
    },
    {
      path: '/qualification/apply',
      name: 'qualification-apply',
      component: () => import('../app/views/QualificationView.vue'),
      meta: { title: '提交审核信息' },
    },
    {
      path: '/qualification/status',
      name: 'qualification-status',
      component: () => import('../app/views/QualificationStatusView.vue'),
      meta: { title: '审核状态' },
    },
    {
      path: '/qualification/rejected',
      name: 'qualification-rejected',
      component: () => import('../app/views/QualificationRejectedView.vue'),
      meta: { title: '资质审核未通过' },
    },
    {
      path: '/qualification/edit',
      name: 'qualification-edit',
      component: () => import('../app/views/QualificationView.vue'),
      meta: { title: '重新提交资质' },
    },
    {
      // 个人中心已并入工作区信息页
      path: '/profile',
      redirect: (to) => ({ path: '/workspace/info', query: to.query }),
    },
    {
      // 工作区：应用内界面，需要登录后才能使用真正的对话
      path: '/workspace',
      component: () => import('../app/views/WorkspaceView.vue'),
      meta: { title: '工作区', chrome: false },
      children: [
        { path: '', redirect: '/workspace/chat' },
        {
          path: 'chat',
          name: 'workspace-chat',
          component: () => import('../app/views/ChatView.vue'),
          meta: { title: '社区书记智能体' },
        },
        {
          path: 'organization',
          name: 'workspace-organization',
          component: () => import('../app/views/OrganizationView.vue'),
          meta: { title: '组织架构' },
        },
        {
          path: 'messages',
          name: 'workspace-messages',
          component: () => import('../app/views/MessagesView.vue'),
          meta: { title: '消息' },
        },
        {
          // 消息详情不再单独成页：在消息页右侧就地展开（?id=），侧边栏与列表不消失
          path: 'messages/:id',
          name: 'workspace-message-detail',
          redirect: (to) => ({ path: '/workspace/messages', query: { id: String(to.params.id) } }),
        },
        {
          path: 'info',
          name: 'workspace-info',
          component: () => import('../app/views/WorkspaceInfoView.vue'),
          meta: { title: '个人信息' },
        },
        {
          // 案例相关工作（新建/编辑）统一在工作区内，浏览仍在 /cases
          path: 'cases/upload',
          name: 'case-upload',
          component: () => import('../site/views/CaseUploadView.vue'),
          meta: { title: '新建案例' },
        },
        {
          path: 'cases',
          name: 'workspace-cases',
          component: () => import('../app/views/MyCasesView.vue'),
          meta: { title: '我的案例' },
        },
        {
          // 案例 / 法规 / 指导文档的原文浏览；聊天里的引用也跳到这里
          path: 'library',
          name: 'workspace-library',
          component: () => import('../app/views/LibraryView.vue'),
          meta: { title: '资料库' },
        },
        {
          // 插件市场：只有平台管理员能上传，普通用户可安装/关闭
          path: 'plugins',
          name: 'workspace-plugins',
          component: () => import('../app/views/PluginMarketView.vue'),
          meta: { title: '插件市场' },
        },
      ],
    },
    {
      // 历史链接兼容
      path: '/organization',
      redirect: '/workspace/organization',
    },
    {
      // 历史链接兼容
      path: '/notifications',
      redirect: '/workspace/messages',
    },
    {
      path: '/notifications/:id',
      redirect: (to) => ({ path: '/workspace/messages', query: { id: String(to.params.id) } }),
    },
    {
      path: '/workspace/info/notifications',
      redirect: '/workspace/messages',
    },
    {
      path: '/workspace/info/notifications/:id',
      redirect: (to) => ({ path: '/workspace/messages', query: { id: String(to.params.id) } }),
    },
    {
      path: '/my/cases',
      redirect: '/workspace/info',
    },
    {
      // 平台管理员（开发者侧）：独立登录与独立布局，与普通用户会话互不干扰
      path: '/manage/login',
      name: 'manage-login',
      component: () => import('../manager/views/LoginView.vue'),
      meta: { title: '管理员登录', chrome: false, guest: true },
    },
    {
      path: '/manage',
      component: () => import('../manager/layouts/ManageLayout.vue'),
      meta: { title: '管理后台', chrome: false, guest: true },
      children: [
        {
          path: '',
          name: 'manage-dashboard',
          component: () => import('../manager/views/DashboardView.vue'),
          meta: { title: '概览' },
        },
        {
          path: 'reviews',
          name: 'manage-reviews',
          component: () => import('../manager/views/ReviewsView.vue'),
          meta: { title: '审核中心' },
        },
        {
          path: 'accounts',
          name: 'manage-accounts',
          component: () => import('../manager/views/AccountsView.vue'),
          meta: { title: '账号管理' },
        },
        {
          path: 'orgs',
          name: 'manage-orgs',
          component: () => import('../manager/views/OrgsView.vue'),
          meta: { title: '组织管理' },
        },
        {
          path: 'plugins',
          name: 'manage-plugins',
          component: () => import('../manager/views/PluginsView.vue'),
          meta: { title: '插件市场' },
        },
      ],
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('../site/views/NotFoundView.vue'),
      meta: { title: '页面未找到' },
    },
  ],
})

let navigationTimer: number | undefined
router.beforeEach(async (to) => {
  window.clearTimeout(navigationTimer)
  navigationTimer = window.setTimeout(showBusyPage, 20000)
  const auth = useAuthStore()
  const alreadyInitialized = auth.ready
  try {
    await auth.initialize()
  } catch {
    window.clearTimeout(navigationTimer)
    showBusyPage()
    return false
  }
  if (alreadyInitialized) await auth.verifySession()
  if (
    !auth.isLoggedIn &&
    !isPublicPath(to.path) &&
    to.meta.authPage !== true &&
    to.meta.guest !== true
  )
    return { path: '/login', query: { redirect: to.fullPath } }
  const completed = completedStepDestination(to.path, to.query.redirect, auth.user)
  if (completed && completed !== to.fullPath) return completed
})

router.afterEach((to, _from, failure) => {
  window.clearTimeout(navigationTimer)
  if (failure) return
  rememberPageLocation(to.path, to.fullPath)
  const pageTitle = typeof to.meta.title === 'string' ? to.meta.title : ''
  document.title = pageTitle ? `${pageTitle} | 亿心通` : '亿心通'
  try {
    window.sessionStorage.removeItem(`yxt_route_recovery:${to.fullPath}`)
  } catch {
    /* Storage is optional. */
  }
})

router.onError((error, to) => {
  console.error('页面资源加载失败', error)
  window.clearTimeout(navigationTimer)
  void to
  showBusyPage()
})

export default router
