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
