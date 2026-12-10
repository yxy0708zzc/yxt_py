import { getLocalUser, localAuthRequest } from '../api/localAuth'
function scopedKey(key: string) {
  return `${key}:${getLocalUser()?.id || 'visitor'}`
}
export interface ProfileDetails {
  name: string
  phone: string
  organization: string
  email: string
  role: string
  region: string
  dataLevel: string
  /** 社区档案：全部选填，有值才会注入到对话提示词 */
  community: CommunityProfile
}

/** 社区档案字段（与后端 accounts.COMMUNITY_FIELDS 一致） */
export interface CommunityProfile {
  name: string
  type: string
  population: string
  households: string
  elderlyRatio: string
  focusGroups: string
  units: string
  mechanisms: string
  frequentIssues: string
  resources: string
  note: string
}

export const COMMUNITY_FIELD_LABELS: { key: keyof CommunityProfile; label: string; placeholder: string }[] = [
  { key: 'name', label: '社区/村名称', placeholder: '例如：幸福里社区' },
  { key: 'type', label: '社区类型', placeholder: '城市社区 / 行政村 / 老旧小区…' },
  { key: 'population', label: '常住人口', placeholder: '例如：3200 人' },
  { key: 'households', label: '户数', placeholder: '例如：1100 户' },
  { key: 'elderlyRatio', label: '老年人口占比', placeholder: '例如：28%' },
  { key: 'focusGroups', label: '重点群体', placeholder: '例如：独居老人、困境儿童' },
  { key: 'units', label: '辖区单位', placeholder: '例如：物业、学校、社区卫生服务站' },
  { key: 'mechanisms', label: '现有议事机制', placeholder: '例如：居民议事会、楼栋长、业委会' },
  { key: 'frequentIssues', label: '高频问题', placeholder: '例如：停车、物业费、噪音' },
  { key: 'resources', label: '可调动资源', placeholder: '例如：党员志愿队 30 人、共建单位 2 家' },
  { key: 'note', label: '补充说明', placeholder: '其他会反复用到的情况' },
]

export function emptyCommunityProfile(): CommunityProfile {
  return {
    name: '',
    type: '',
    population: '',
    households: '',
    elderlyRatio: '',
    focusGroups: '',
    units: '',
    mechanisms: '',
    frequentIssues: '',
    resources: '',
    note: '',
  }
}

const PROFILE_KEY = 'yxt_profile_details'

/** 后端 `profile` 接口返回的 payload（扁平字段 + community 子对象） */
type RemoteProfile = Record<string, unknown>

const DETAIL_KEYS = ['name', 'phone', 'organization', 'email', 'role', 'region', 'dataLevel'] as const

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function mergeCommunity(stored: Partial<CommunityProfile> | undefined, remote: unknown): CommunityProfile {
  const merged = emptyCommunityProfile()
  if (stored) for (const { key } of COMMUNITY_FIELD_LABELS) merged[key] = asText(stored[key])
  if (remote && typeof remote === 'object') {
    const source = remote as Record<string, unknown>
    for (const { key } of COMMUNITY_FIELD_LABELS) {
      const value = asText(source[key])
      if (value) merged[key] = value
    }
  }
  return merged
}

/** 只拼真实数据：登录名兜底 → 本地镜像 → 后端已保存值（优先生效）。前端不造任何样例资料。 */
function mergeDetails(
  username: string,
  stored: Partial<ProfileDetails>,
  remote: RemoteProfile,
): ProfileDetails {
  const merged: ProfileDetails = {
    name: username,
    phone: '',
    organization: '',
    email: '',
    role: '',
    region: '',
    dataLevel: '',
    community: mergeCommunity(stored.community, remote.community),
  }
  for (const key of DETAIL_KEYS) {
    const local = asText(stored[key])
    if (local) merged[key] = local
    const saved = asText(remote[key])
    if (saved) merged[key] = saved
  }
  return merged
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(scopedKey(key))
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson<T>(key: string, value: T) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(scopedKey(key), JSON.stringify(value))
  } catch {
    // 浏览器禁用存储时仍保留当前会话内的状态。
  }
}

export function readProfileDetails(): ProfileDetails {
  const user = getLocalUser()
  const stored = readJson<Partial<ProfileDetails>>(PROFILE_KEY, {})
  return mergeDetails(user?.username || '', stored, (user?.profile ?? {}) as RemoteProfile)
}

/** 登录后从后端拉取已保存的个人资料（含社区档案），并刷新本地镜像。失败时返回 null。 */
export async function loadProfileDetails(): Promise<ProfileDetails | null> {
  if (!getLocalUser()) return null
  try {
    const data = await localAuthRequest<{ profile?: RemoteProfile }>('profile')
    const stored = readJson<Partial<ProfileDetails>>(PROFILE_KEY, {})
    const details = mergeDetails(getLocalUser()?.username || '', stored, data?.profile ?? {})
    saveProfileDetails(details)
    return details
  } catch {
    return null
  }
}

export function saveProfileDetails(profile: ProfileDetails) {
  writeJson(PROFILE_KEY, profile)
}
