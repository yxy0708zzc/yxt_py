// 浏览器侧 token 存取（对齐全站约定：JWT 存 localStorage，8 小时有效）
// 独立成模块以避免 api ↔ store 循环依赖（参照社区契约 createCommunityApi({getToken}) 的注入思路）

const TOKEN_KEY = 'yxt_token'

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    /* 隐私模式等场景下静默失败，登录态仅保留在内存 */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* 同上 */
  }
}
