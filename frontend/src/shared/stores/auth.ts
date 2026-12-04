import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { AuthUser, AdminPermission } from '../types/cases'
import { LocalAuthError, localAuthRequest, setLocalUser, flushBeforeLogout } from '../api/localAuth'
import { clearToken, setToken } from '../api/token'
export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const ready = ref(false)
  let initialization: Promise<void> | null = null
  let verification: Promise<void> | null = null
  let sessionRevision = 0
  const isLoggedIn = computed(() => user.value !== null)
  const isAdmin = computed(() => user.value?.role === 'admin')
  const isSuperAdmin = computed(() => isAdmin.value && Boolean(user.value?.isSuperAdmin))
  const can = (permission: AdminPermission) =>
    isAdmin.value && (isSuperAdmin.value || Boolean(user.value?.permissions?.includes(permission)))
  const isQualified = computed(() => user.value?.qualification === 'approved')
  function persist(value: AuthUser | null) {
    user.value = value
    setLocalUser(value)
    // A mock-component marker, never a server authentication token.
    if (value) setToken('local-authenticated')
    else clearToken()
    try {
      window.localStorage.removeItem('yxt_user')
    } catch {
      /* Cookies authenticate even if browser storage is disabled. */
    }
  }
  async function initialize() {
    if (ready.value) return
    const revision = sessionRevision
    const fetchMe = () => localAuthRequest<{ user: AuthUser | null }>('me')
    initialization ??= (async () => {
      let result: { user: AuthUser | null }
      try {
        result = await fetchMe()
      } catch (error) {
        if (revision !== sessionRevision) throw error
        if (error instanceof LocalAuthError && [401, 403].includes(error.status)) throw error
        // 后端重启、瞬时网络故障：等 1.2 秒重试一次，避免首屏直接跳「页面繁忙」
        await new Promise((resolve) => setTimeout(resolve, 1200))
        if (revision !== sessionRevision) throw error
        result = await fetchMe()
      }
      if (revision === sessionRevision) persist(result.user)
    })()
      .catch((error) => {
        if (revision !== sessionRevision) return
        if (error instanceof LocalAuthError && [401, 403].includes(error.status)) persist(null)
        else throw error
      })
      .finally(() => {
        initialization = null
      })
    await initialization
    ready.value = true
  }
  async function login(username: string, password: string) {
    const result = await localAuthRequest<{ user: AuthUser }>('login', { username, password })
    sessionRevision++
    verification = null
    persist(result.user)
    ready.value = true
  }
  async function verifySession() {
    if (!ready.value) return initialize()
    if (verification) return verification
    const revision = sessionRevision
    const request = localAuthRequest<{ user: AuthUser | null }>('me')
      .then((result) => {
        if (revision === sessionRevision) persist(result.user)
      })
      .catch((error) => {
        if (revision !== sessionRevision) return
        if (error instanceof LocalAuthError && [401, 403].includes(error.status)) persist(null)
        // Temporary server/network failure is not a logout. Backend actions still authenticate.
      })
      .finally(() => {
        if (verification === request) verification = null
      })
    verification = request
    await request
  }
  async function logout() {
    sessionRevision++
    verification = null
    await flushBeforeLogout()
    // Invalidate checks started while durable records were being flushed too.
    sessionRevision++
    verification = null
    persist(null)
    try {
      await localAuthRequest('logout', {})
    } catch {
      /* UI stays logged out if the local service is unavailable. */
    }
  }
  return {
    user,
    ready,
    isLoggedIn,
    isAdmin,
    isSuperAdmin,
    can,
    isQualified,
    initialize,
    verifySession,
    login,
    logout,
  }
})
