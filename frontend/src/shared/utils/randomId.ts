// crypto.randomUUID 仅在安全上下文（HTTPS / localhost）可用；通过
// http:// 外部地址映射访问时必须退回到时间戳+随机数，否则对话与
// 记录入队会直接抛 TypeError。
export function randomId(prefix = 'id') {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}`
  )
}
