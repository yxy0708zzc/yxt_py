import { getLocalUser } from '../api/localAuth'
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
}

export interface NotificationAttachment {
  id: string
  filename: string
  ext?: string
  size?: number
}

export interface NotificationItem {
  id: string
  title: string
  body: string
  createdAt: string
  read: boolean
  attachments?: NotificationAttachment[]
}

const PROFILE_KEY = 'yxt_profile_details'
const NOTIFICATIONS_KEY = 'yxt_notifications'

export const DEFAULT_PROFILE_DETAILS: ProfileDetails = {
  name: '奔跑的超级图瓦',
  phone: '138****6201',
  organization: '朝阳区朝阳街道办事处',
  email: 'li@yixintong.cn',
  role: '社区网格员',
  region: '北京市 · 朝阳区',
  dataLevel: '内部',
}

export const DEFAULT_NOTIFICATIONS: NotificationItem[] = [
  {
    id: 'qualification-review',
    title: '资质审核结果通知',
    body: '尊敬的用户，您提交的资质审核材料未通过本次审核。未通过原因可能为证件照片不清晰、材料不齐全，或与填写信息不一致。您可以进入个人中心，根据系统提示补充或重新上传相关材料后再次提交。我们会在 1–3 个工作日内完成复核。',
    createdAt: '2026年09月02日 22:39',
    read: false,
  },
  {
    id: 'case-uploaded',
    title: '您的个人案例“老旧小区物业信托制”已上传成功。',
    body: '案例已进入审核队列。审核完成后，我们会通过消息中心告知结果；审核通过的案例将进入个人案例库并可按授权范围展示。',
    createdAt: '2026年09月02日 22:39',
    read: false,
  },
  {
    id: 'case-approved',
    title: '您的个人案例“错时停车共享倡议”已通过审核。',
    body: '案例已经通过内容与隐私检查，可以在个人案例库中查看。感谢您为基层治理经验沉淀作出的贡献。',
    createdAt: '2026年09月01日 18:26',
    read: false,
  },
  {
    id: 'security-reminder',
    title: '账号安全提醒：请勿向他人泄露登录信息',
    body: '亿心通不会通过消息索要密码、验证码或访问令牌。如发现异常登录，请及时修改密码并联系平台服务人员。',
    createdAt: '2026年08月30日 09:18',
    read: true,
  },
  {
    id: 'service-update',
    title: '社区案例服务更新通知',
    body: '个人案例编辑、审核状态查询与驳回意见查看功能已更新。如遇问题，可在联系我们页面提交反馈。',
    createdAt: '2026年08月28日 16:05',
    read: true,
  },
  {
    id: 'maintenance',
    title: '系统维护提醒',
    body: '平台将在本周末进行例行维护。维护期间部分对话记录和案例服务可能短暂不可用，请提前保存正在编辑的内容。',
    createdAt: '2026年08月26日 12:00',
    read: true,
  },
]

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
  const defaults =
    user?.kind === 'test'
      ? DEFAULT_PROFILE_DETAILS
      : {
          name: user?.username || '',
          phone: '',
          organization: '',
          email: '',
          role: user?.role === 'admin' ? '管理员' : '演示用户',
          region: '',
          dataLevel: '内部',
        }
  return { ...defaults, ...readJson<Partial<ProfileDetails>>(PROFILE_KEY, {}), ...user?.profile }
}

export function saveProfileDetails(profile: ProfileDetails) {
  writeJson(PROFILE_KEY, profile)
}

export function readNotifications(): NotificationItem[] {
  return readJson<NotificationItem[]>(NOTIFICATIONS_KEY, []).map((item) => ({
    ...item,
  }))
}

export function saveNotifications(items: NotificationItem[]) {
  writeJson(NOTIFICATIONS_KEY, items)
}
