// 插件市场（声明式插件）：市场浏览 + 安装 / 关闭 / 卸载；上传只在管理后台。
import { localAuthRequest } from './localAuth'

export interface PluginLink {
  label: string
  href: string
}

export interface PluginCapabilities {
  prompt_fragments?: string[]
  modes?: string[]
  tools?: string[]
  links?: PluginLink[]
}

export interface PluginCardItem {
  slug: string
  name: string
  summary: string
  category: string
  icon: string
  version: string
  installs: number
  updatedAt: string
  installed: boolean
  enabled: boolean
  installedVersion: string
  fragmentCount: number
  modes: string[]
  tools: string[]
  links: PluginLink[]
}

export interface PluginMarketResult {
  plugins: PluginCardItem[]
  categories: { name: string; count: number }[]
  total: number
  installed: number
}

export interface PluginVersionItem {
  version: string
  changelog: string
  publishedAt: string
  size: number
}

export interface PluginDetail {
  slug: string
  name: string
  summary: string
  category: string
  icon: string
  version: string
  installs: number
  updatedAt: string
  description: string
  capabilities: PluginCapabilities
  installed: boolean
  enabled: boolean
  installedVersion: string
  versions: PluginVersionItem[]
}

export const pluginsApi = {
  list: () => localAuthRequest<PluginMarketResult>('plugins'),
  detail: (slug: string) =>
    localAuthRequest<{ plugin: PluginDetail }>(`plugins/${encodeURIComponent(slug)}`),
  install: (slug: string, version?: string) =>
    localAuthRequest<{ ok: boolean; version: string; enabled: boolean }>(
      `plugins/${encodeURIComponent(slug)}/install`,
      version ? { version } : {},
    ),
  toggle: (slug: string, enabled: boolean) =>
    localAuthRequest<{ ok: boolean; enabled: boolean }>(
      `plugins/${encodeURIComponent(slug)}/toggle`,
      { enabled },
    ),
  uninstall: (slug: string) =>
    localAuthRequest<{ ok: boolean }>(`plugins/${encodeURIComponent(slug)}/uninstall`, {}),
}
