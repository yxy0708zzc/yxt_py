import { appPath } from '../utils/appPath'
export interface SiteRelease {
  schema?: number
  version: string
  notes: string
  targets?: string[]
  downloads: Record<'win32' | 'darwin', { url: string; sha256?: string }>
}
export interface SiteUpdateStatus {
  current_version: string
  update: Omit<SiteRelease, 'targets'> | null
  check_message: string
}
export async function siteUpdateRequest<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(appPath(`/api/v1/${path}`), {
    method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.message || '更新服务暂时不可用')
  return result.data as T
}
