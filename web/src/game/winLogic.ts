import type { RoleId } from './roles'
import { isWerewolfTeam } from './roles'

export type WinOutcome = {
  summary: string
}

export function computeWin(args: {
  finalRoleByUid: Record<string, RoleId>
  deadUids: string[]
  playerUids: string[]
  noWolfNoMinionVote: { tally: Record<string, number>; allWin: boolean } | null
}): WinOutcome {
  const { finalRoleByUid, deadUids, playerUids, noWolfNoMinionVote } = args
  const dead = new Set(deadUids)

  const hasWolf = playerUids.some((u) => finalRoleByUid[u] === 'werewolf')
  const hasMinion = playerUids.some((u) => finalRoleByUid[u] === 'minion')

  const tannerDead = playerUids.some((u) => finalRoleByUid[u] === 'tanner' && dead.has(u))
  const anyWolfDead = playerUids.some((u) => finalRoleByUid[u] === 'werewolf' && dead.has(u))

  if (tannerDead) {
    if (hasWolf && !anyWolfDead) {
      return { summary: '皮匠死亡且没有狼人死亡：狼人失败，皮匠胜利。' }
    }
    if (anyWolfDead) {
      return { summary: '皮匠死亡且至少一名狼人死亡：村庄阵营胜利。' }
    }
    if (!hasWolf) {
      return { summary: '皮匠死亡且场上没有狼人：皮匠单独胜利。' }
    }
  }

  if (hasWolf) {
    const anyWolfTeamDead = playerUids.some((u) => isWerewolfTeam(finalRoleByUid[u]!) && dead.has(u))
    if (!anyWolfTeamDead) {
      return { summary: '狼人阵营胜利：没有狼人死亡。' }
    }
    return { summary: '好人阵营胜利：至少一名狼人死亡。' }
  }

  if (!hasWolf && !hasMinion) {
    if (noWolfNoMinionVote) {
      return noWolfNoMinionVote.allWin
        ? { summary: '没有狼人也没有爪牙：全部平票，全员胜利。' }
        : { summary: '没有狼人也没有爪牙：有人出局，全员失败。' }
    }
    return { summary: '没有狼人也没有爪牙：请根据投票结果判定（平票全员胜 / 有人出局全员败）。' }
  }

  if (!hasWolf && hasMinion) {
    const minionDead = playerUids.some((u) => finalRoleByUid[u] === 'minion' && dead.has(u))
    const nonMinionDead = playerUids.some(
      (u) => finalRoleByUid[u] !== 'minion' && dead.has(u),
    )
    if (minionDead) return { summary: '好人阵营胜利：爪牙死亡。' }
    if (nonMinionDead) return { summary: '爪牙胜利：一名非爪牙玩家死亡。' }
  }

  return { summary: '游戏结束。' }
}
