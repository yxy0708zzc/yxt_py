export const colorScale = [
  { label: '暂无数据', color: '#e7e8ec' },
  { label: '尚未点亮', color: '#f4e5e5' },
  { label: '1–9', color: '#efc1c1' },
  { label: '10–29', color: '#dc8c8e' },
  { label: '30–49', color: '#c95059' },
  { label: '50+', color: '#a91d2d' },
]
export function regionColor(total: number, count: number) {
  return colorScale[
    total === 0 ? 0 : count === 0 ? 1 : count < 10 ? 2 : count < 30 ? 3 : count < 50 ? 4 : 5
  ]!.color
}
