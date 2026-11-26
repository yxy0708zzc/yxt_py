import type { AuthUser } from '../types/cases'
import { getLocalUser } from '../api/localAuth'
import { stripAppBase } from './appPath'

const rememberedPages = new Map<string, string>()
const resumablePages = new Set(['/cases', '/community', '/profile', '/my/cases'])
function bookmarkKey(path: string) {
  return `yxt_page_location:${getLocalUser()?.id || 'visitor'}:${path}`
}
export function rememberPageLocation(path: string, fullPath: string) {
  if (!resumablePages.has(path)) return
  const key = bookmarkKey(path)
  rememberedPages.set(key, fullPath)
  try {
    window.sessionStorage.setItem(key, fullPath)
  } catch {
    /* Optional storage. */
  }
}
export function rememberedPageLocation(path: string) {
  if (!resumablePages.has(path)) return path
  const key = bookmarkKey(path)
  let value = rememberedPages.get(key)
  try {
    value = window.sessionStorage.getItem(key) || value
  } catch {
    /* Optional storage. */
  }
  const destination = safeDestination(value, path)
  return destination.split(/[?#]/)[0] === path ? destination : path
}

export function safeDestination(value: unknown, fallback = '/profile'): string {
  if (typeof value !== 'string') return fallback
  // 部署在子路径时，来自 <a href> 或地址栏的值会带 base 前缀（/yixintong/cases），
  // 而 vue-router 的路径不带；不剥离就会被解析成 /yixintong/yixintong/cases 落到 404。
  const destination = stripAppBase(value)
  if (
    !destination.startsWith('/') ||
    destination.startsWith('//') ||
    /[\\\u0000-\u001f]/.test(destination)
  )
    return fallback
  const path = destination.split(/[?#]/)[0]
  if (
    path === '/register' ||
    path === '/access-required' ||
    path === '/login' ||
    path?.startsWith('/login/')
  )
    return fallback
  return destination
}

export function qualificationDestination(user: AuthUser | null): string {
  if (user?.qualification === 'approved' || user?.qualification === 'pending')
    return '/qualification/status'
  return user?.qualification === 'rejected' ? '/qualification/edit' : '/qualification/apply'
}

/** Skip completed login/application steps; never treat a query as proof of qualification. */
export function completedStepDestination(
  path: string,
  redirect: unknown,
  user: AuthUser | null,
): string | undefined {
  if (!user) return
  if (['/login', '/login/account', '/register', '/access-required'].includes(path))
    return safeDestination(redirect, '/workspace/chat')
  if (
    ['/qualification/apply', '/qualification/edit'].includes(path) &&
    ['pending', 'approved'].includes(user.qualification || '')
  )
    return '/qualification/status'
  if (path === '/qualification/rejected' && user.qualification !== 'rejected')
    return '/qualification/status'
}

export function listReturnDestination(value: unknown, fallback = '/cases'): string {
  const destination = safeDestination(value, fallback)
  return ['/cases', '/profile', '/my/cases', '/workspace/info'].includes(
    destination.split(/[?#]/)[0] || '',
  )
    ? destination
    : fallback
}
