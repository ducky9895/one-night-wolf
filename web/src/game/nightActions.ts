import type { RoleId } from './roles'
import { ROLE_LABEL } from './roles'
import type { Assignment } from './nightSchedule'

export type NightIntent =
  | { kind: 'doppelganger'; targetUid: string }
  | { kind: 'werewolf_center'; index: 0 | 1 | 2 }
  | { kind: 'seer_player'; targetUid: string }
  | { kind: 'seer_center'; a: 0 | 1 | 2; b: 0 | 1 | 2 }
  | { kind: 'robber'; targetUid: string | null }
  | { kind: 'troublemaker'; a: string; b: string }
  | { kind: 'drunk'; centerIndex: 0 | 1 | 2 }

export function slotNeedsPlayerIntent(slotRole: RoleId, actorCount: number): boolean {
  if (actorCount === 0) return false
  if (slotRole === 'werewolf') return actorCount === 1
  if (slotRole === 'minion' || slotRole === 'mason' || slotRole === 'insomniac') return false
  return true
}

function names(
  uids: string[],
  nameByUid: Record<string, string>,
): string {
  return uids.map((u) => nameByUid[u] ?? u).join('、')
}

export function applyNightStep(args: {
  slotRole: RoleId
  actorUids: string[]
  intent: NightIntent | null
  assignments: Record<string, Assignment>
  center: [RoleId, RoleId, RoleId]
  nameByUid: Record<string, string>
  /** Single actor for intent steps */
  primaryActor: string | null
}): {
  assignments: Record<string, Assignment>
  center: [RoleId, RoleId, RoleId]
  messages: Record<string, string[]>
} {
  const assignments = Object.fromEntries(
    Object.entries(args.assignments).map(([k, v]) => [k, { ...v }]),
  ) as Record<string, Assignment>
  const center = [...args.center] as [RoleId, RoleId, RoleId]
  const messages: Record<string, string[]> = {}
  const push = (uid: string, line: string) => {
    messages[uid] = messages[uid] ?? []
    messages[uid]!.push(line)
  }

  const { slotRole, nameByUid } = args

  if (slotRole === 'doppelganger' && args.primaryActor && args.intent?.kind === 'doppelganger') {
    const t = args.intent.targetUid
    const role = assignments[t]?.currentRole
    if (!role) throw new Error('无效目标')
    assignments[args.primaryActor]!.currentRole = role
    push(args.primaryActor, `你复制了 ${nameByUid[t] ?? t} 的身份：${ROLE_LABEL[role]}。`)
    return { assignments, center, messages }
  }

  if (slotRole === 'werewolf') {
    const wolves = args.actorUids.filter((u) => assignments[u]?.currentRole === 'werewolf')
    // 本步骤可能无人是狼人（为了完整执行 NIGHT_SCHEDULE 仍会进入此分支）；此时空执行。
    if (wolves.length === 0) {
      return { assignments, center, messages }
    }
    if (wolves.length >= 2) {
      for (const w of wolves) {
        const others = wolves.filter((x) => x !== w)
        push(w, `狼同伴：${names(others, nameByUid)}。`)
      }
      return { assignments, center, messages }
    }
    if (wolves.length === 1 && args.intent?.kind === 'werewolf_center') {
      const w = wolves[0]!
      const idx = args.intent.index
      const seen = center[idx]
      if (!seen) throw new Error('中央牌无效')
      push(w, `中央第 ${idx + 1} 张是：${ROLE_LABEL[seen]}。`)
      return { assignments, center, messages }
    }
    throw new Error('狼人行动未完成')
  }

  if (slotRole === 'minion') {
    const wolves = Object.entries(assignments)
      .filter(([, a]) => a.currentRole === 'werewolf')
      .map(([u]) => u)
    for (const m of args.actorUids) {
      if (assignments[m]?.currentRole === 'minion') {
        push(m, wolves.length ? `狼人：${names(wolves, nameByUid)}。` : '场上没有狼人（爪牙视角）。')
      }
    }
    return { assignments, center, messages }
  }

  if (slotRole === 'mason') {
    const masons = args.actorUids.filter((u) => assignments[u]?.currentRole === 'mason')
    if (masons.length >= 2) {
      for (const m of masons) {
        const others = masons.filter((x) => x !== m)
        push(m, `另一名守夜人：${names(others, nameByUid)}。`)
      }
    } else if (masons.length === 1) {
      push(masons[0]!, '只有你一名守夜人。')
    }
    return { assignments, center, messages }
  }

  if (slotRole === 'seer' && args.primaryActor && args.intent) {
    const p = args.primaryActor
    if (args.intent.kind === 'seer_player') {
      const t = args.intent.targetUid
      const role = assignments[t]?.currentRole
      if (!role || t === p) throw new Error('无效目标')
      push(p, `你查看了 ${nameByUid[t] ?? t}：${ROLE_LABEL[role]}。`)
      return { assignments, center, messages }
    }
    if (args.intent.kind === 'seer_center') {
      const { a, b } = args.intent
      if (a === b) throw new Error('请选择两张不同的中央牌')
      const ra = center[a]
      const rb = center[b]
      if (ra === undefined || rb === undefined) throw new Error('中央牌无效')
      push(p, `中央第 ${a + 1} 张：${ROLE_LABEL[ra]}；第 ${b + 1} 张：${ROLE_LABEL[rb]}。`)
      return { assignments, center, messages }
    }
    throw new Error('预言家行动无效')
  }

  if (slotRole === 'robber' && args.primaryActor && args.intent?.kind === 'robber') {
    const p = args.primaryActor
    const target = args.intent.targetUid
    if (target === null) {
      push(p, '你选择不交换。')
      return { assignments, center, messages }
    }
    if (target === p) throw new Error('不能选择自己')
    const ar = assignments[p]!.currentRole
    const br = assignments[target]!.currentRole
    assignments[p]!.currentRole = br
    assignments[target]!.currentRole = ar
    push(p, `你与 ${nameByUid[target] ?? target} 交换。你现在的身份是：${ROLE_LABEL[br]}。`)
    return { assignments, center, messages }
  }

  if (slotRole === 'troublemaker' && args.primaryActor && args.intent?.kind === 'troublemaker') {
    const { a, b } = args.intent
    if (a === b) throw new Error('请选择两名不同玩家')
    const ar = assignments[a]!.currentRole
    const br = assignments[b]!.currentRole
    assignments[a]!.currentRole = br
    assignments[b]!.currentRole = ar
    push(args.primaryActor, `你交换了 ${nameByUid[a] ?? a} 与 ${nameByUid[b] ?? b} 的身份牌（未查看）。`)
    return { assignments, center, messages }
  }

  if (slotRole === 'drunk' && args.primaryActor && args.intent?.kind === 'drunk') {
    const p = args.primaryActor
    const idx = args.intent.centerIndex
    const pr = assignments[p]!.currentRole
    const cr = center[idx]
    if (cr === undefined) throw new Error('中央牌无效')
    assignments[p]!.currentRole = cr
    center[idx] = pr
    push(p, `你与中央第 ${idx + 1} 张交换。你没有查看新身份。`)
    return { assignments, center, messages }
  }

  if (slotRole === 'insomniac' && args.primaryActor) {
    const p = args.primaryActor
    const r = assignments[p]!.currentRole
    push(p, `你当前的身份是：${ROLE_LABEL[r]}。`)
    return { assignments, center, messages }
  }

  return { assignments, center, messages }
}
