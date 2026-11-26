import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import HomeView from './HomeView.vue'
import { useAuthStore } from '../../shared/stores/auth'
import { localAuthRequest } from '../../shared/api/localAuth'

vi.mock('../../shared/api/localAuth', () => ({
  localAuthRequest: vi.fn(),
  setLocalUser: vi.fn(),
  flushBeforeLogout: vi.fn().mockResolvedValue(undefined),
}))
const user = { id: 'home-test-user', username: '演示1', role: 'user', kind: 'demo' }
async function setup() {
  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ['/', '/chat', '/login', '/products', '/cases'].map(path => ({
      path, component: { render: () => null },
    })),
  })
  const app = createSSRApp(HomeView).use(pinia).use(router)
  await router.push('/')
  await router.isReady()
  const renderLinks = async () => (await renderToString(app)).match(/<a\b[^>]*>[\s\S]*?<\/a>/g) || []
  return { router, auth: useAuthStore(pinia), renderLinks }
}
describe('homepage login-aware start links', () => {
  beforeEach(() => vi.mocked(localAuthRequest).mockReset())
  it('logged out: main and bottom buttons go to login with a chat redirect', async () => {
    const { router, renderLinks } = await setup()
    const links = await renderLinks()
    const target = router.resolve({ path: '/login', query: { redirect: '/chat' } }).href
    expect(links.find(link => link.includes('pill-button--primary'))).toContain('开始使用')
    for (const marker of ['pill-button--primary', 'pill-button--light']) {
      expect(links.find(link => link.includes(marker))).toContain(`href="${target}"`)
    }
  })
  it('login, visit other pages and return: both buttons say start chat and never request a password', async () => {
    const { auth, router, renderLinks } = await setup()
    vi.mocked(localAuthRequest).mockResolvedValue({ user })
    await auth.login('演示1', 'fixture-password')
    for (const path of ['/products', '/', '/cases', '/']) {
      await router.push(path)
      await auth.verifySession()
    }
    const links = await renderLinks()
    for (const marker of ['pill-button--primary', 'pill-button--light']) {
      const link = links.find(link => link.includes(marker))
      expect(link).toContain('开始使用')
      expect(link).toContain('href="/chat"')
      expect(link).not.toContain('/login')
    }
  })
  it('a restored session shows start chat; logout returns both buttons to login', async () => {
    const { auth, renderLinks } = await setup()
    vi.mocked(localAuthRequest).mockResolvedValue({ user })
    await auth.initialize()
    expect((await renderLinks()).find(link => link.includes('pill-button--primary'))).toContain('开始使用')
    await auth.logout()
    const links = await renderLinks()
    expect(links.find(link => link.includes('pill-button--primary'))).toContain('开始使用')
    expect(links.find(link => link.includes('pill-button--light'))).toContain('开始使用')
    for (const marker of ['pill-button--primary', 'pill-button--light']) {
      expect(links.find(link => link.includes(marker))).toContain('/login?')
    }
  })
})
