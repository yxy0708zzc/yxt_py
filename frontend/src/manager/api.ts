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
  settings: { model: string; concurrency: number }
}

export interface ManageOrganization {
  id: string
  name: string
  createdAt: string
  members: number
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
}
