// 地区显示格式化（案例库共用）

/**
 * 短格式（卡片/行内元信息）：只显示「省 · 市」两级，不显示区县；
 * 直辖市（province === city，如北京市/天津市/上海市/重庆市）只显示市名。
 * 例：('浙江省','杭州市') → '浙江省 · 杭州市'；('北京市','北京市') → '北京市'
 */
export function formatRegionShort(province: string, city: string, sep = ' · '): string {
  return province === city ? city : `${province}${sep}${city}`
}

/**
 * 详情格式（详情页/信息卡）：省 · 区县（有区县时），直辖市同样只到市辖区展示。
 * 例：('北京市','北京市','朝阳区') → '北京市 · 朝阳区'；('浙江省','杭州市',null) → '浙江省 · 杭州市'
 */
export function formatRegionFull(province: string, city: string, district: string | null | undefined): string {
  if (district) return `${province} · ${district}`
  return formatRegionShort(province, city)
}
