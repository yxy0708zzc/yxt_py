import type { AuthUser } from '../types/cases'
import { appPath } from '../utils/appPath'
let currentUser: AuthUser | null = null
export const getLocalUser = () => currentUser
export function setLocalUser(user: AuthUser | null) {
  currentUser = user
}
export class LocalAuthError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}
export async function localAuthRequest<T>(
  path: string,
  body?: unknown,
  options?: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE' },
): Promise<T> {
  const method = options?.method ?? (body === undefined ? 'GET' : 'POST')
  const requestBody =
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    currentUser &&
    !['login', 'logout', 'applications'].includes(path)
      ? { ownerId: currentUser.id, ...body }
      : body
  let response: Response
  try {
    response = await fetch(appPath(`/api/local-auth/${path}`), {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(requestBody),
      signal: AbortSignal.timeout(15000),
    })
  } catch (error) {
    const timeout =
      error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
    throw new LocalAuthError(
      timeout ? '请求超时，请稍后重试（服务可能正在重启）' : '网络异常，请检查连接后重试',
      timeout ? 408 : 0,
    )
  }
  // 服务偶尔会返回空正文（重启中 / 连接被中断），这里做兜底解析，避免抛出 JSON 原始错误
  const raw = await response.text().catch(() => '')
  let parsed: { message?: string } = {}
  if (raw) {
    try {
      parsed = JSON.parse(raw) as { message?: string }
    } catch {
      parsed = {}
    }
  }
  if (!response.ok)
    throw new LocalAuthError(parsed.message || `账户服务异常（${response.status}）`, response.status)
  if (!raw) throw new LocalAuthError('服务暂时没有返回内容，请稍后重试', 503)
  return parsed as T
}
export interface Application {
  id: string
  name: string
  organization: string
  email: string
  phone: string
  status: 'pending' | 'approved' | 'rejected'
  created_at: string
  account_name?: string
  reason?: string
}
export interface QualifiedCommunity {
  id: string
  name: string
  regionCode: string
}
export interface QualificationRequest {
  id: string
  user_id: string
  username: string
  information: Record<string, string>
  community_id: string
  status: 'pending' | 'approved' | 'rejected'
  reason?: string
  created_at: string
}
let beforeLogout: (() => Promise<void>) | undefined
export function registerBeforeLogout(handler: () => Promise<void>) {
  beforeLogout = handler
}
export async function flushBeforeLogout() {
  try {
    await beforeLogout?.()
  } catch {
    /* Retry durable pending records on the next login. */
  }
}
