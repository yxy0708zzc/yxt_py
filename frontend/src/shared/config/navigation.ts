export interface NavigationItem {
  label: string
  to: string
}

// 顶层导航只放"展示/浏览"类页面；对话属于应用层，统一由首页「开始使用」或账户菜单进入。
export const primaryNavigation: NavigationItem[] = [
  { label: '首页', to: '/' },
  { label: '产品', to: '/products' },
  { label: '社区', to: '/community' },
  { label: '案例库', to: '/cases' },
  { label: '关于', to: '/about' },
  { label: '联系我们', to: '/contact' },
]

// 未登录也能浏览的展示型页面。对话与工作区、案例上传、资质等仍需登录。
const PUBLIC_PREFIXES = ['/products', '/community', '/cases', '/about', '/contact', '/access-required']

/** 访客可访问的页面：首页与导航里的展示栏目。 */
export function isPublicPath(path: string): boolean {
  if (path === '/') return true
  // 上传自己的案例需要登录，别被 /cases 前缀放行
  if (path === '/cases/upload' || path.startsWith('/cases/upload/')) return false
  return PUBLIC_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}
