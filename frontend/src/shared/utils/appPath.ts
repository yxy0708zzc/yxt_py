// 子路径部署（如 http://host/yixintong/）时，Vite 的 base 只会重写 index.html
// 里的资源引用；源码中手写的 /api、/maps 等站点内绝对路径不会自动加前缀。
// 这些请求必须显式拼上 base，否则部署到子路径后全部请求打到根路径而 404。
// 默认 base 为 '/'，此时 appPath 原样返回，本地开发与既有测试不受影响。
function normalizeBase(base: string | undefined): string {
  if (!base || base === '/') return ''
  return base.replace(/\/+$/, '')
}

/** 把站点内绝对路径拼上部署 base：appPath('/api/v1/x') → '/yixintong/api/v1/x'。 */
export function appPath(path: string, base: string | undefined = import.meta.env.BASE_URL): string {
  const prefix = normalizeBase(base)
  if (!prefix) return path
  return path.startsWith('/') ? `${prefix}${path}` : `${prefix}/${path}`
}

/**
 * appPath 的宽松版：给的是配置项，可能是完整 URL（http://host:8501/api）或空串，
 * 只有站点内相对路径（以单个 / 开头）才拼 base，其余原样返回。
 */
export function appBaseUrl(url: string, base: string | undefined = import.meta.env.BASE_URL): string {
  return url.startsWith('/') && !url.startsWith('//') ? appPath(url, base) : url
}

/**
 * 反向操作：剥掉浏览器地址上的 base 前缀，还原成 vue-router 认识的路径。
 * 带 base 的构建里 <a href> 是 '/yixintong/cases'，而 route.fullPath 是 '/cases'；
 * 直接拿前者去 router.push / replace 会被解析成 '/yixintong/yixintong/cases'，
 * 匹配到通配路由后整页变成 404。所有来自 href、?redirect= 的值都必须先过这里。
 */
export function stripAppBase(
  value: string,
  base: string | undefined = import.meta.env.BASE_URL,
): string {
  const prefix = normalizeBase(base)
  if (!prefix) return value
  const match = /^([^?#]*)([\s\S]*)$/.exec(value)
  const pathname = match?.[1] ?? value
  const rest = match?.[2] ?? ''
  if (pathname === prefix) return `/${rest}`
  return pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) + rest : value
}
