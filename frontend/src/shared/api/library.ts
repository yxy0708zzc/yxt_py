// 资料库（案例 / 法规 / 指导文档）浏览接口。
// 与 AI 用的检索口径一致：案例只读 `local_cases` 已审核条目，法规只读 `status='active'`，
// 指导文档只读 `guides.enabled=1`。
import { localAuthRequest } from './localAuth'

export interface LibraryCounts {
  cases: number
  laws: number
  guides: number
}

export interface LibraryCaseItem {
  id: string
  title: string
  category: string
  region: string
  summary: string
  updatedAt: string
}

export interface LibraryLawItem {
  id: string
  name: string
  category: string
  docNo: string
  effective: string
  scope: string
  excerpt: string
  updatedAt: string
}

export interface LibraryGuideItem {
  id: string
  name: string
  category: string
  when: string
  keywords: string[]
  length: number
  updatedAt: string
}

export interface LibraryLawDetail {
  id: string
  name: string
  category: string
  docNo: string
  effective: string
  scope: string
  keywords: string
  paragraphs: string[]
  updatedAt: string
}

export interface LibraryGuideDetail {
  id: string
  name: string
  category: string
  content: string
  truncated: boolean
  length: number
}

/** 案例详情沿用 local_cases 的载荷形状（字段不固定，展示时按需取）。 */
export type LibraryCaseDetail = Record<string, unknown> & {
  id: string
  title?: string
  category?: string
  province?: string
  city?: string
  district?: string
  body?: string
  benefit?: string
  source?: string
  updated_at?: string
}

function query(params: Record<string, string | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value)
  }
  const suffix = search.toString()
  return suffix ? `?${suffix}` : ''
}

export const libraryApi = {
  counts: () => localAuthRequest<LibraryCounts>('library/counts'),
  cases: (params: { q?: string; category?: string } = {}) =>
    localAuthRequest<{ cases: LibraryCaseItem[] }>(`library/cases${query(params)}`),
  caseDetail: (id: string) =>
    localAuthRequest<{ case: LibraryCaseDetail }>(
      `library/cases/${encodeURIComponent(id)}`,
    ),
  laws: (params: { q?: string; category?: string } = {}) =>
    localAuthRequest<{ laws: LibraryLawItem[] }>(`library/laws${query(params)}`),
  lawDetail: (id: string) =>
    localAuthRequest<{ law: LibraryLawDetail }>(`library/laws/${encodeURIComponent(id)}`),
  guides: (params: { q?: string } = {}) =>
    localAuthRequest<{ guides: LibraryGuideItem[] }>(`library/guides${query(params)}`),
  guideDetail: (id: string) =>
    localAuthRequest<{ guide: LibraryGuideDetail }>(
      `library/guides/${encodeURIComponent(id)}`,
    ),
}
