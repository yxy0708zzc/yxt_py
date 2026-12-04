import type { InjectionKey, Ref } from 'vue'
import { z } from 'zod'
import mockData from '../../shared/mock/community.mock.json'
import { localAuthRequest, getLocalUser, LocalAuthError } from '../../shared/api/localAuth'
import { appBaseUrl, appPath } from '../../shared/utils/appPath'

const regionSchema = z
  .object({
    code: z.string().regex(/^\d{6}$/),
    name: z.string(),
    parentCode: z.string().nullable(),
    level: z.enum(['province', 'city', 'district']),
    total: z.number().int().nonnegative(),
    litCount: z.number().int().nonnegative(),
    updatedAt: z.string().nullable(),
  })
  .refine((region) => region.litCount <= region.total)

const storySchema = z.object({
  id: z.string(),
  regionCode: z.string(),
  regionName: z.string(),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  topic: z.string(),
  updatedAt: z.string(),
})

const overviewSchema = z.object({
  regions: z.array(regionSchema),
  totalCommunities: z.number().int().nonnegative(),
  litCommunities: z.number().int().nonnegative(),
  litRegions: z.number().int().nonnegative(),
  updatedAt: z.string().nullable(),
  source: z.string(),
  demo: z.boolean(),
})

const detailSchema = z.object({
  region: regionSchema,
  children: z.array(regionSchema),
  communities: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      regionName: z.string(),
      lit: z.boolean(),
    }),
  ),
  total: z.number().int(),
  truncated: z.boolean(),
})

const meSchema = z.object({
  communityId: z.string().nullable(),
  communityName: z.string().nullable(),
  regionName: z.string().nullable(),
  verified: z.boolean(),
  lit: z.boolean(),
})

export type Region = z.infer<typeof regionSchema>
export type Story = z.infer<typeof storySchema>
export type Overview = z.infer<typeof overviewSchema>
export type RegionDetail = z.infer<typeof detailSchema>
export type Me = z.infer<typeof meSchema>

interface MockRegion {
  code: string
  name: string
  parentCode: string | null
  level: 'province' | 'city' | 'district'
}

interface MockCommunity {
  id: string
  name: string
  regionCode: string
  verified: boolean
  isPublic: boolean
  updatedAt: string
  litAt: string | null
}

interface MockStory {
  id: string
  regionCode: string
  title: string
  summary: string
  body: string
  topic: string
  published: boolean
  updatedAt: string
}

interface MockDataset {
  source: string
  updatedAt: string
  regions: MockRegion[]
  communities: MockCommunity[]
  stories: MockStory[]
}

const dataset = mockData as MockDataset
const configuredBase = (import.meta.env.VITE_COMMUNITY_API_BASE as string | undefined)?.trim()

export const isCommunityMock = !configuredBase

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function validateBaseUrl(baseUrl: string) {
  if (!/^https?:\/\//.test(baseUrl)) return
  if (/^https:\/\//.test(baseUrl)) return
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(baseUrl)) return
  throw new Error('远程社区 API 必须使用 HTTPS')
}

export function createCommunityApi({
  getToken,
  baseUrl = appPath('/api/community'),
}: {
  getToken: () => string
  baseUrl?: string
}) {
  const normalized = baseUrl.replace(/\/$/, '')
  validateBaseUrl(normalized)

  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
    method = 'GET',
    auth = false,
  ) {
    const controller = new AbortController()
    const abort = () => controller.abort()
    if (signal?.aborted) controller.abort()
    signal?.addEventListener('abort', abort, { once: true })
    let timedOut = false
    const timer = window.setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 12_000)

    try {
      const token = auth ? getToken() : ''
      const response = await fetch(`${normalized}${path}`, {
        method,
        signal: controller.signal,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'same-origin',
      })
      let raw: unknown
      try {
        raw = await response.json()
      } catch {
        throw new ApiError(response.status, '服务返回了无法读取的数据，请重试')
      }
      if (!response.ok) {
        const detail =
          typeof raw === 'object' && raw && 'detail' in raw && typeof raw.detail === 'string'
            ? raw.detail
            : '加载失败，请稍后重试'
        throw new ApiError(response.status, detail)
      }
      const parsed = z.object({ data: schema }).safeParse(raw)
      if (!parsed.success) throw new ApiError(502, '数据格式异常，请联系管理员')
      return parsed.data.data
    } catch (error) {
      if (timedOut) throw new ApiError(408, '请求超时，请检查网络后重试')
      if (
        error instanceof ApiError ||
        (error instanceof DOMException && error.name === 'AbortError')
      ) {
        throw error
      }
      throw new ApiError(0, '网络连接失败，请检查网络后重试')
    } finally {
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  }

  return {
    overview: (signal?: AbortSignal) => request('/overview', overviewSchema, signal),
    stories: (signal?: AbortSignal) => request('/stories', z.array(storySchema), signal),
    story: (id: string, signal?: AbortSignal) =>
      request(`/stories/${encodeURIComponent(id)}`, storySchema, signal),
    region: (code: string, signal?: AbortSignal) =>
      request(`/regions/${encodeURIComponent(code)}`, detailSchema, signal),
    me: (signal?: AbortSignal) => request('/me', meSchema, signal, 'GET', true),
    light: () => request('/lights', z.object({ created: z.boolean() }), undefined, 'POST', true),
  }
}

let serverLights = new Set<string>()
function readExtraLights() {
  return serverLights
}
async function loadServerLights() {
  // 社区数据本身是前端展示数据；后端暂未提供点亮接口时按"没有点亮记录"处理，
  // 不能让 404 把整张地图带崩（后端目前还没有 community/lights）。
  try {
    const result = await localAuthRequest<{ communityIds: string[] }>('community/lights')
    serverLights = new Set(result.communityIds ?? [])
  } catch {
    serverLights = new Set()
  }
}
async function localCommunityRequest<T>(path: string, body?: unknown) {
  try {
    return await localAuthRequest<T>(path, body)
  } catch (error) {
    if (error instanceof LocalAuthError) throw new ApiError(error.status, error.message)
    throw error
  }
}

function mockDelay<T>(value: T, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = window.setTimeout(() => resolve(structuredClone(value)), 120)
    signal?.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer)
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
  })
}

function buildMockOverview(): Overview {
  const extraLights = readExtraLights()
  const publicCommunities = dataset.communities.filter((item) => item.verified && item.isPublic)
  const regions = dataset.regions.map<Region>((region) => ({
    ...region,
    total: 0,
    litCount: 0,
    updatedAt: null,
  }))
  const byCode = new Map(regions.map((region) => [region.code, region]))

  for (const place of publicCommunities) {
    const region = byCode.get(place.regionCode)
    if (!region) continue
    region.total += 1
    if (place.litAt || extraLights.has(place.id)) region.litCount += 1
    if (!region.updatedAt || place.updatedAt > region.updatedAt) region.updatedAt = place.updatedAt
  }

  const levelOrder = { district: 0, city: 1, province: 2 }
  for (const region of [...regions].sort((a, b) => levelOrder[a.level] - levelOrder[b.level])) {
    const parent = region.parentCode ? byCode.get(region.parentCode) : undefined
    if (!parent) continue
    parent.total += region.total
    parent.litCount += region.litCount
    if (region.updatedAt && (!parent.updatedAt || region.updatedAt > parent.updatedAt)) {
      parent.updatedAt = region.updatedAt
    }
  }

  const provinces = regions.filter((region) => region.level === 'province')
  return {
    regions,
    totalCommunities: provinces.reduce((sum, region) => sum + region.total, 0),
    litCommunities: provinces.reduce((sum, region) => sum + region.litCount, 0),
    litRegions: provinces.filter((region) => region.litCount > 0).length,
    updatedAt: dataset.updatedAt,
    source: dataset.source,
    demo: true,
  }
}

export function createMockCommunityApi({ getToken }: { getToken: () => string }) {
  return {
    overview: async (signal?: AbortSignal) => {
      await loadServerLights()
      return mockDelay(buildMockOverview(), signal)
    },
    stories: (signal?: AbortSignal) => {
      const overview = buildMockOverview()
      const names = new Map(overview.regions.map((region) => [region.code, region.name]))
      const stories = dataset.stories
        .filter((story) => story.published)
        .map<Story>((story) => ({
          ...story,
          regionName: names.get(story.regionCode) ?? '未知地区',
        }))
      return mockDelay(stories, signal)
    },
    story: async (id: string, signal?: AbortSignal) => {
      const stories = await createMockCommunityApi({ getToken }).stories(signal)
      const story = stories.find((item) => item.id === id)
      if (!story) throw new ApiError(404, '内容不存在或尚未发布')
      return story
    },
    region: async (code: string, signal?: AbortSignal) => {
      await loadServerLights()
      const overview = buildMockOverview()
      const selected = overview.regions.find((region) => region.code === code)
      if (!selected) throw new ApiError(404, '地区不存在')
      const codes = new Set([code])
      for (let depth = 0; depth < 2; depth += 1) {
        for (const region of overview.regions) {
          if (region.parentCode && codes.has(region.parentCode)) codes.add(region.code)
        }
      }
      const extraLights = readExtraLights()
      const names = new Map(overview.regions.map((region) => [region.code, region.name]))
      const all = dataset.communities.filter(
        (item) => item.verified && item.isPublic && codes.has(item.regionCode),
      )
      const result: RegionDetail = {
        region: selected,
        children: overview.regions.filter((region) => region.parentCode === code),
        communities: all.slice(0, 100).map((item) => ({
          id: item.id,
          name: item.name,
          regionName: names.get(item.regionCode) ?? '未知地区',
          lit: Boolean(item.litAt || extraLights.has(item.id)),
        })),
        total: selected.total,
        truncated: all.length > 100,
      }
      return mockDelay(result, signal)
    },
    me: async (signal?: AbortSignal) => {
      if (!getToken()) throw new ApiError(401, '请先登录后再点亮社区')
      try {
        return mockDelay(await localCommunityRequest<Me>('community/me'), signal)
      } catch (error) {
        // 后端还没有点亮相关接口，不能让它把社区页带崩
        if (error instanceof ApiError && error.status === 404) {
          return mockDelay(
            {
              communityId: null,
              communityName: null,
              regionName: null,
              verified: false,
              lit: false,
            },
            signal,
          )
        }
        throw error
      }
    },
    light: async () => {
      if (!getToken()) throw new ApiError(401, '请先登录后再点亮社区')
      const result = await localCommunityRequest<{ created: boolean }>('community/light', {})
      await loadServerLights()
      return mockDelay(result)
    },
  }
}

export function createConfiguredCommunityApi({ getToken }: { getToken: () => string }) {
  const local = createMockCommunityApi({ getToken })
  const remote = configuredBase
    ? createCommunityApi({ getToken, baseUrl: appBaseUrl(configuredBase) })
    : null
  return new Proxy(local, {
    get(_target, key) {
      return Reflect.get(remote && !getLocalUser() ? remote : local, key)
    },
  })
}

export async function startCommunityDemoSession() {
  if (!configuredBase) return 'mock-community-user'
  const base = appBaseUrl(configuredBase).replace(/\/$/, '')
  validateBaseUrl(base)
  const response = await fetch(`${base}/demo-session`, {
    method: 'POST',
    headers: { 'x-community-demo': 'local' },
    credentials: 'same-origin',
  })
  const body = (await response.json().catch(() => null)) as {
    token?: string
    detail?: string
  } | null
  if (!response.ok || !body?.token) {
    throw new ApiError(response.status, body?.detail ?? '演示登录失败')
  }
  return body.token
}

export type CommunityApi = ReturnType<typeof createCommunityApi>

export const communityKey: InjectionKey<{
  api: CommunityApi
  sessionVersion: Ref<number>
  requestLogin: () => void
  demoLogin?: () => Promise<void>
}> = Symbol('community')
