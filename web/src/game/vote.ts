/** Tally: how many votes each uid received. */
export function tallyVotes(votes: Record<string, string>): Record<string, number> {
  const tally: Record<string, number> = {}
  for (const target of Object.values(votes)) {
    tally[target] = (tally[target] ?? 0) + 1
  }
  return tally
}

/**
 * 每人恰好收到 1 票 → 无人出局（你提供的规则）。
 * 否则：得票最高者全部出局（并列则都死）。
 */
export function deathsFromTally(
  aliveUids: string[],
  tally: Record<string, number>,
): string[] {
  if (aliveUids.length === 0) return []
  const allExactlyOne = aliveUids.every((u) => (tally[u] ?? 0) === 1)
  if (allExactlyOne) return []

  const max = Math.max(0, ...aliveUids.map((u) => tally[u] ?? 0))
  if (max <= 0) return []
  return aliveUids.filter((u) => (tally[u] ?? 0) === max)
}

/** 猎人：投给猎人的玩家一并出局。 */
export function applyHunterChain(args: {
  initialDead: string[]
  votes: Record<string, string>
  finalRoleByUid: Record<string, string>
}): string[] {
  const dead = new Set(args.initialDead)
  const hunterUids = Object.entries(args.finalRoleByUid)
    .filter(([, r]) => r === 'hunter')
    .map(([u]) => u)

  let added = true
  while (added) {
    added = false
    for (const h of hunterUids) {
      if (!dead.has(h)) continue
      for (const [voter, target] of Object.entries(args.votes)) {
        if (target === h && !dead.has(voter)) {
          dead.add(voter)
          added = true
        }
      }
    }
  }
  return [...dead]
}
