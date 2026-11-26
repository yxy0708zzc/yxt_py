// 案例库类型定义（与 shared/contracts/cases.md 一致）

export type CaseStatus = 'pending' | 'approved' | 'rejected'

export type CaseSort = 'latest' | 'popular'

export type CaseViewMode = 'card' | 'list'

/** 列表项（不含正文与四段摘要，性能约束见契约 §1.1；uploader_id/reject_reason 仅个人列表返回） */
export interface CaseListItem {
  id: string
  title: string
  province: string
  city: string
  district: string | null
  region_code: string
  category: string
  tags: string[]
  benefit: string
  source: string
  status: CaseStatus
  reject_reason?: string | null
  uploader_id?: string | null
  uploader_name: string | null
  view_count: number
  created_at: string
  updated_at: string
}

/** 详情（全字段） */
export interface CaseDetail extends CaseListItem {
  summary_background: string
  summary_approach: string
  summary_outcome: string
  summary_reusable: string
  body: string
  extra_info: string | null
}

export interface CaseListQuery {
  category?: string
  q?: string
  region_code?: string
  sort?: CaseSort
  page?: number
  pageSize?: number
}

export interface PagedResult<T> {
  data: T[]
  page: number
  pageSize: number
  total: number
}

export interface CaseCategoryCount {
  name: string
  count: number
}

export interface RegionStat {
  region_code: string
  count: number
}

export interface MyCaseStatusCounts {
  all: number
  pending: number
  approved: number
  rejected: number
}

export interface MyCaseListResult extends PagedResult<CaseListItem> {
  counts: MyCaseStatusCounts
}

/** 上传/编辑表单提交体（契约 §4.1） */
export interface CasePayload {
  title: string
  province: string
  city: string
  district?: string | null
  region_code: string
  category: string
  tags: string[]
  body: string
  benefit?: string
  summary_background?: string
  summary_approach?: string
  summary_outcome?: string
  summary_reusable?: string
  extra_info?: string | null
}

export interface AuthUser {
  isSuperAdmin?: boolean
  isEnabled?: boolean
  permissions?: AdminPermission[]
  qualification?: 'unverified' | 'pending' | 'approved' | 'rejected'
  communityId?: string | null
  profile?: Record<string, string>
  kind?: string
  id: string
  username: string
  role: 'user' | 'admin'
}
export type AdminPermission = 'reviewApplications' | 'reviewQualifications' | 'reviewCases' | 'resetPasswords' | 'viewResearch' | 'viewBackend'

/** API 错误：保留 HTTP 状态码以便区分 401/404 等场景 */
export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}
