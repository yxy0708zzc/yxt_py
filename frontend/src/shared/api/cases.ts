// 案例库 API 客户端
// 契约：shared/contracts/cases.md
// 双提供者：
//   - mock：读 frontend/src/mock/ 副本（npm run dev 零后端可跑；q=__error__ 模拟失败态）
//   - http：VITE_CASES_API_BASE 非空时启用，指向真实后端（如 /api 或 http://localhost:8501/api）
import type {
  AuthUser,
  CaseCategoryCount,
  CaseDetail,
  CaseListItem,
  CaseListQuery,
  CasePayload,
  CaseStatus,
  MyCaseListResult,
  PagedResult,
  RegionStat,
} from '../types/cases'
import { ApiError } from '../types/cases'
import { getToken } from './token'
import mockData from '../mock/cases.mock.json'
import { appBaseUrl } from '../utils/appPath'

import { getLocalUser, localAuthRequest } from './localAuth'

export interface CasesApi {
  listCases(query: CaseListQuery): Promise<PagedResult<CaseListItem>>
  listCategories(): Promise<CaseCategoryCount[]>
  getRegionStats(): Promise<{ data: RegionStat[]; updated_at: string }>
  getCase(id: string): Promise<CaseDetail>
  createCase(payload: CasePayload): Promise<{ id: string; status: CaseStatus }>
  listMyCases(status: string, page: number, pageSize: number): Promise<MyCaseListResult>
  getMyCase(id: string): Promise<CaseDetail>
  updateMyCase(id: string, payload: CasePayload): Promise<{ id: string; status: CaseStatus }>
  /** 开发辅助：mock 登录/真实登录由 stores/auth.ts 负责，此处只暴露当前身份解析 */
  whoami(): AuthUser | null
}

// ---------------------------------------------------------------------------
// 公共工具
// ---------------------------------------------------------------------------

interface MockUser {
  id: string
  username: string
  role: 'user' | 'admin'
  token: string
}

const mockUsers = (mockData as { users?: MockUser[] }).users ?? []

/** 按 Bearer token 解析 mock 用户；真实后端时返回 null（身份由后端校验） */
export function resolveMockUser(token: string | null): AuthUser | null {
  if (token === 'local-authenticated') return getLocalUser()
  if (!token) return null
  const hit = mockUsers.find((u) => u.token === token)
  return hit ? { id: hit.id, username: hit.username, role: hit.role } : null
}

function authHeaders(): Record<string, string> {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

// ---------------------------------------------------------------------------
// HTTP 提供者
// ---------------------------------------------------------------------------

async function request<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(init?.headers ?? {}) },
  })
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    /* 非 JSON 响应 */
  }
  if (!res.ok) {
    const detail =
      body && typeof body === 'object' && 'detail' in body && typeof body.detail === 'string'
        ? body.detail
        : `请求失败（${res.status}）`
    throw new ApiError(res.status, detail)
  }
  return body as T
}

function qs(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

function createHttpCasesApi(base: string): CasesApi {
  const b = base.replace(/\/$/, '')
  return {
    whoami: () => null,
    listCases: (query) => request(`${b}`, `/cases${qs({ ...query })}`),
    listCategories: async () =>
      (await request<{ data: CaseCategoryCount[] }>(b, '/cases/categories')).data,
    getRegionStats: () => request(b, '/cases/region-stats'),
    getCase: async (id) =>
      (await request<{ data: CaseDetail }>(b, `/cases/${encodeURIComponent(id)}`)).data,
    createCase: async (payload) =>
      (
        await request<{ data: { id: string; status: CaseStatus } }>(b, '/cases', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      ).data,
    listMyCases: (status, page, pageSize) =>
      request(b, `/my/cases${qs({ status, page, pageSize })}`),
    getMyCase: async (id) =>
      (await request<{ data: CaseDetail }>(b, `/my/cases/${encodeURIComponent(id)}`)).data,
    updateMyCase: async (id, payload) =>
      (
        await request<{ data: { id: string; status: CaseStatus } }>(
          b,
          `/my/cases/${encodeURIComponent(id)}`,
          { method: 'PUT', body: JSON.stringify(payload) },
        )
      ).data,
  }
}

// ---------------------------------------------------------------------------
// mock 提供者（本地内存数据，模拟网络延迟、401/404/失败态）
// ---------------------------------------------------------------------------

type MockCase = CaseDetail & { status: CaseStatus }

const LATENCY_MS = 220
const ERROR_KEYWORD = '__error__'

function cloneCases(): MockCase[] {
  return (mockData.cases as unknown as MockCase[]).map((c) => ({ ...c, tags: [...c.tags] }))
}

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS))
}

function requireUser(): AuthUser {
  const user = getLocalUser() || resolveMockUser(getToken())
  if (!user) throw new ApiError(401, '登录后查看正文')
  return user
}

/** 近似生产 ngram 全文检索行为的轻量打分：标题 > 标签 > 收益 > 正文 */
function scoreCase(c: MockCase, keyword: string): number {
  const q = keyword.trim()
  if (!q) return 0
  let score = 0
  if (c.title.includes(q)) score += 3
  if (c.tags.some((t) => t.includes(q))) score += 2
  if (c.benefit.includes(q)) score += 1
  if (c.body.includes(q)) score += 1
  return score
}

/** 公共列表字段（与 server/cases/core.mjs toListItem 一致：不含正文/摘要/uploader_id/reject_reason） */
function toListItem(c: MockCase): CaseListItem {
  const {
    body: _body,
    summary_background: _a,
    summary_approach: _b,
    summary_outcome: _c,
    summary_reusable: _d,
    extra_info: _e,
    uploader_id: _f,
    reject_reason: _g,
    ...item
  } = c
  return item
}

/** 个人案例列表字段（补充 reject_reason / uploader_id，与后端 toMyListItem 一致） */
function toMyListItem(c: MockCase): CaseListItem {
  const {
    body: _body,
    summary_background: _a,
    summary_approach: _b,
    summary_outcome: _c,
    summary_reusable: _d,
    extra_info: _e,
    ...item
  } = c
  return item
}

function paginate<T>(items: T[], page: number, pageSize: number): PagedResult<T> {
  const total = items.length
  const start = (page - 1) * pageSize
  return { data: items.slice(start, start + pageSize), page, pageSize, total }
}

function createMockCasesApi(): CasesApi {
  // 会话内可变副本：上传/编辑/审核在页面刷新前生效
  const cases = cloneCases()
  const localIds = new Set<string>()
  async function loadLocalCases() {
    const owner = getLocalUser()?.id
    if (owner) {
      const [mine, published] = await Promise.all([
        localAuthRequest<{ cases: MockCase[] }>('cases/mine'),
        localAuthRequest<{ cases: MockCase[] }>('cases/public'),
      ])
      if (getLocalUser()?.id !== owner) throw new ApiError(409, '账户已切换，请重试')
      for (let index = cases.length - 1; index >= 0; index--) if (localIds.has(cases[index]!.id)) cases.splice(index, 1)
      localIds.clear()
      for (const item of [...published.cases, ...mine.cases]) {
        const index = cases.findIndex((c) => c.id === item.id)
        if (index >= 0) cases[index] = item
        else cases.unshift(item)
        localIds.add(item.id)
      }
    } else {
      for (let index = cases.length - 1; index >= 0; index--) if (localIds.has(cases[index]!.id)) cases.splice(index, 1)
      localIds.clear()
    }
  }

  function applyPublicList(query: CaseListQuery): PagedResult<CaseListItem> {
    if (query.q?.trim() === ERROR_KEYWORD) {
      throw new ApiError(500, '模拟的加载失败（用于测试失败态）')
    }
    const page = Math.max(1, query.page ?? 1)
    const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 12))
    let rows = cases.filter((c) => c.status === 'approved')

    if (query.category) rows = rows.filter((c) => c.category === query.category)
    if (query.region_code) {
      const rc = query.region_code
      rows = rows.filter((c) =>
        rc.length === 2 ? c.region_code.startsWith(rc) : c.region_code === rc,
      )
    }
    const keyword = query.q?.trim()
    if (keyword) {
      rows = rows
        .map((c) => ({ c, s: scoreCase(c, keyword) }))
        .filter((r) => r.s > 0)
        .sort((a, b) => b.s - a.s || b.c.updated_at.localeCompare(a.c.updated_at))
        .map((r) => r.c)
    } else if (query.sort === 'popular') {
      rows = [...rows].sort((a, b) => b.view_count - a.view_count)
    } else {
      rows = [...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    }
    return paginate(rows.map(toListItem), page, pageSize)
  }

  return {
    whoami: () => getLocalUser() || resolveMockUser(getToken()),

    listCases: async (query) => { await loadLocalCases(); return delay(applyPublicList(query)) },

    listCategories: async () => {
      await loadLocalCases()
      const counts = new Map<string, number>()
      for (const c of cases) {
        if (c.status === 'approved') counts.set(c.category, (counts.get(c.category) ?? 0) + 1)
      }
      return delay([...counts.entries()].map(([name, count]) => ({ name, count })))
    },

    getRegionStats: async () => {
      await loadLocalCases()
      const counts = new Map<string, number>()
      for (const c of cases) {
        if (c.status === 'approved') counts.set(c.region_code, (counts.get(c.region_code) ?? 0) + 1)
      }
      return delay({
        data: [...counts.entries()].map(([region_code, count]) => ({ region_code, count })),
        updated_at: new Date().toISOString(),
      })
    },

    getCase: async (id) => {
      const user = requireUser()
      await loadLocalCases()
      const found = cases.find((c) => c.id === id)
      if (!found) throw new ApiError(404, '案例不存在或未公开')
      if (found.status !== 'approved' && found.uploader_id !== user.id && user.role !== 'admin') {
        throw new ApiError(404, '案例不存在或未公开')
      }
      found.view_count += 1
      return delay({ ...found, tags: [...found.tags] })
    },

    createCase: async (payload) => {
      requireUser()
      if (getLocalUser()) {
        const result = await localAuthRequest<{ data: MockCase }>('cases/create', { payload })
        cases.unshift(result.data)
        localIds.add(result.data.id)
        return { id: result.data.id, status: result.data.status }
      }
      throw new ApiError(403, '请使用真实本地账户登录，并由管理员完成资质核验')
    },

    listMyCases: async (status, page, pageSize) => {
      const user = requireUser()
      await loadLocalCases()
      const mine = cases
        .filter((c) => c.uploader_id === user.id)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      const counts = {
        all: mine.length,
        pending: mine.filter((c) => c.status === 'pending').length,
        approved: mine.filter((c) => c.status === 'approved').length,
        rejected: mine.filter((c) => c.status === 'rejected').length,
      }
      const filtered = status === 'all' ? mine : mine.filter((c) => c.status === status)
      return delay({ ...paginate(filtered.map(toMyListItem), page, pageSize), counts })
    },

    getMyCase: async (id) => {
      const user = requireUser()
      await loadLocalCases()
      const found = cases.find((c) => c.id === id && c.uploader_id === user.id)
      if (!found) throw new ApiError(404, '案例不存在')
      return delay({ ...found, tags: [...found.tags] })
    },

    updateMyCase: async (id, payload) => {
      requireUser()
      if (getLocalUser()) {
        const result = await localAuthRequest<{ data: MockCase }>('cases/update', { id, payload })
        const index = cases.findIndex((c) => c.id === id)
        if (index >= 0) cases[index] = result.data
        else cases.unshift(result.data)
        localIds.add(result.data.id)
        return { id: result.data.id, status: result.data.status }
      }
      throw new ApiError(403, '请由管理员完成本地账户资质核验')
    },
  }
}

// ---------------------------------------------------------------------------
// 提供者选择：VITE_CASES_API_BASE 非空 → 真实后端；默认 mock
// ---------------------------------------------------------------------------

const base = appBaseUrl(
  (import.meta.env.VITE_CASES_API_BASE as string | undefined)?.trim() ?? '',
).replace(/\/$/, '') || undefined

const useHttp = !!base && !getLocalUser()
export const casesApi: CasesApi = useHttp ? createHttpCasesApi(base!) : createMockCasesApi()

export const isMockApi = !useHttp
