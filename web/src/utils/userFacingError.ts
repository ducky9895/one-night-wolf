type AnyError = unknown

function asString(x: unknown): string {
  return typeof x === 'string' ? x : ''
}

function extractCode(e: any): string {
  // FirebaseError usually has `code` like "permission-denied" or "auth/..."
  return asString(e?.code)
}

function extractMessage(e: any): string {
  return asString(e?.message)
}

export function toUserMessage(e: AnyError, fallback: string): string {
  const code = extractCode(e)
  const msg = extractMessage(e)

  // Business-level messages we throw ourselves
  if (msg === 'Not signed in') return '你还未登录，请刷新页面后重试。'
  if (msg === 'Room not found') return '房间不存在或已被删除。'
  if (msg === 'Game already started') return '游戏已开始，无法加入该房间。'
  if (msg.includes('步骤已过期')) return '该步骤已结束/过期，请等待进入下一步。'
  if (msg.startsWith('等待玩家操作')) return '正在等待玩家提交操作…'
  if (msg === '未到超时时间') return '本步尚未结束，请等待倒计时结束。'

  // Firebase / Firestore common codes
  if (code.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    return '权限不足：你没有权限执行此操作，或房间状态不允许。'
  }
  if (code.includes('not-found')) return '资源不存在（可能房间已结束或被删除）。'
  if (code.includes('unauthenticated') || code.startsWith('auth/')) return '登录状态失效，请刷新页面后重试。'
  if (code.includes('unavailable') || code.includes('deadline-exceeded')) {
    return '网络不稳定，请稍后重试。'
  }
  if (code.includes('failed-precondition')) return '当前状态不允许该操作。'
  if (code.includes('resource-exhausted')) return '请求过于频繁，请稍后再试。'

  // Fallback to message if it looks user-friendly; otherwise fallback.
  if (msg && !msg.toLowerCase().includes('permission') && msg.length <= 80) return msg
  return fallback
}

