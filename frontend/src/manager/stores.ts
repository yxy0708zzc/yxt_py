import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { manageApi, type PlatformAdmin } from './api'

/** 平台管理员会话：与普通用户 store 完全独立（cookie 也是分开的）。 */
export const useManageStore = defineStore('manage', () => {
  const user = ref<PlatformAdmin | null>(null)
  const ready = ref(false)
  const isLoggedIn = computed(() => user.value !== null)

  async function ensure() {
    if (ready.value) return isLoggedIn.value
    try {
      const result = await manageApi.me()
      user.value = result.user
    } catch {
      user.value = null
    } finally {
      ready.value = true
    }
    return isLoggedIn.value
  }

  async function login(username: string, password: string) {
    const result = await manageApi.login(username, password)
    user.value = result.user
    ready.value = true
  }

  async function logout() {
    await manageApi.logout().catch(() => {})
    user.value = null
    ready.value = true
  }

  return { user, ready, isLoggedIn, ensure, login, logout }
})
