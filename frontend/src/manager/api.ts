import { appPath } from '../shared/utils/appPath'

export interface PlatformAdmin {
  username: string
  role: 'platform_admin'
}

export interface ManageOverview {
  operator: string
  counts: {
    users: number
    organizations: number
    conversations: number
    documents: number
  }
  pending: Record<string, number>
  pendingTotal?: number
  settings: { model: string; concurrency: number }
}

export interface ManageOrganization {
  id: string
  name: string
  createdAt: string
  members: number
  accounts?: number
  units: number
  adminUsername: string
}

export interface ManageApplication {
  id: string
  name: string
  organization: string
  email: string
  phone: string
  status: 'pending' | 'approved' | 'rejected'
  reason?: string | null
  created_at: string
}

export interface ManageQualification {
  id: string
  userId: string
  username: string
  name: string
  status: 'pending' | 'approved' | 'rejected'
  reason: string
  createdAt: string
  reviewedAt: string
  communityId: string
  communityName: string
  information: Record<string, unknown>
}

export interface ManageUserCase {
  id: string
  userId: string
  username: string
  status: 'pending' | 'approved' | 'rejected'
  reason: string
  createdAt: string
  updatedAt: string
  payload: Record<string, unknown>
}

export interface ManageMetrics {
  from: string
  to: string
  days: string[]
  series: {
    logins: number[]
    activeUsers: number[]
    messages: number[]
    documents: number[]
    newUsers: number[]
    cases: number[]
  }
  totals: Record<string, number>
}

export interface ManageUser {
  id: string
  username: string
  role: string
  kind: string
  qualification: string
  isEnabled: boolean
  isSuperAdmin: boolean
  orgId: string
  orgName: string
  communityName: string
  createdAt: string
}

/** 插件包（声明式插件，管理端视角） */
export interface ManagePlugin {
  id: string
  slug: string
  name: string
  summary: string
  category: string
  icon: string
  status: 'published' | 'offline' | 'draft'
  version: string
  versions: number
  installs: number
  updatedAt: string
}

export interface ManagePluginInstall {
  userId: string
  username: string
  version: string
  enabled: boolean
  installedAt: string
}

export class ManageError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(appPath(`/api/manage/${path}`), {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const raw = await response.text()
  let parsed: { message?: string } & Record<string, unknown> = {}
  if (raw) {
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = {}
    }
  }
  if (!response.ok) {
    throw new ManageError(String(parsed.message || `管理接口异常（${response.status}）`), response.status)
  }
  return parsed as T
}

export const manageApi = {
  status: () => request<{ configured: boolean }>('status'),
  login: (username: string, password: string) =>
    request<{ user: PlatformAdmin }>('login', { username, password }),
  logout: () => request<{ ok: boolean }>('logout', {}),
  me: () => request<{ user: PlatformAdmin }>('me'),
  overview: () => request<ManageOverview>('overview'),
  metrics: (params: { from?: string; to?: string } = {}) => {
    const query = new URLSearchParams()
    if (params.from) query.set('from', params.from)
    if (params.to) query.set('to', params.to)
    const suffix = query.toString()
    return request<ManageMetrics>(`metrics${suffix ? `?${suffix}` : ''}`)
  },
  organizations: () => request<{ organizations: ManageOrganization[] }>('organizations'),
  createOrganization: (payload: {
    name: string
    adminUsername: string
    adminPassword: string
    adminName?: string
  }) =>
    request<{ org: { id: string; name: string }; admin: { id: string; username: string } }>(
      'organizations',
      payload,
    ),
  applications: () => request<{ applications: ManageApplication[] }>('applications'),
  reviewApplication: (
    id: string,
    payload: { approved: boolean; username?: string; reason?: string },
  ) =>
    request<{ ok: boolean; status: string; userId?: string; username?: string }>(
      `applications/${id}/review`,
      payload,
    ),
  qualifications: (status = 'all') =>
    request<{ qualifications: ManageQualification[] }>(`qualifications?status=${status}`),
  reviewQualification: (
    id: string,
    payload: { approved: boolean; reason?: string; communityId?: string },
  ) => request<{ ok: boolean; status: string }>(`qualifications/${id}/review`, payload),
  cases: (status = 'pending') => request<{ cases: ManageUserCase[] }>(`cases?status=${status}`),
  reviewCase: (id: string, payload: { approved: boolean; reason?: string }) =>
    request<{ ok: boolean; status: string }>(`cases/${id}/review`, payload),
  users: (params: { q?: string; status?: string; orgId?: string } = {}) => {
    const query = new URLSearchParams()
    if (params.q) query.set('q', params.q)
    if (params.status) query.set('status', params.status)
    if (params.orgId) query.set('orgId', params.orgId)
    const suffix = query.toString()
    return request<{ users: ManageUser[] }>(`users${suffix ? `?${suffix}` : ''}`)
  },
  setUserEnabled: (id: string, enabled: boolean) =>
    request<{ ok: boolean; enabled: boolean }>(`users/${id}/enabled`, { enabled }),
  resetUserPassword: (id: string, password: string) =>
    request<{ ok: boolean }>(`users/${id}/password`, { password }),
  plugins: () => request<{ plugins: ManagePlugin[]; directory: string }>('plugins'),
  setPluginStatus: (id: string, status: 'published' | 'offline' | 'draft') =>
    request<{ ok: boolean; status: string }>(`plugins/${id}/publish`, { status }),
  pluginInstalls: (id: string) =>
    request<{ installs: ManagePluginInstall[] }>(`plugins/${id}/installs`),
  /** 上传插件 zip（根目录 manifest.json）；走 multipart，不能复用 JSON request()。 */
  uploadPlugin: async (file: File, changelog: string) => {
    const form = new FormData()
    form.append('file', file)
    form.append('changelog', changelog)
    const response = await fetch(appPath('/api/manage/plugins/upload'), {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    })
    const raw = await response.text()
    let parsed: { message?: string; slug?: string; version?: string; name?: string } = {}
    if (raw) {
      try {
        parsed = JSON.parse(raw)
      } catch {
        parsed = {}
      }
    }
    if (!response.ok)
      throw new ManageError(
        String(parsed.message || `上传失败（${response.status}）`),
        response.status,
      )
    return parsed as { slug: string; name: string; version: string }
  },
}

