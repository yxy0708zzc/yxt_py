export const BUSY_MESSAGE = '页面繁忙，请刷新后重试'
export function refreshPage() {
  window.location.reload()
}
export function showBusyPage() {
  window.dispatchEvent(new Event('yxt:page-busy'))
}
