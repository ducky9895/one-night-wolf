import type { RoleId } from './roles'
import { NIGHT_SCHEDULE } from './roles'

export type Assignment = { initialRole: RoleId; currentRole: RoleId }

/** Werewolves / masons wake together; others one actor per slot (deck has ≤1 of each except wolves/mason/villager). */
export function getActorsForNightSlot(
  slotRole: RoleId,
  assignments: Record<string, Assignment>,
): string[] {
  const uids = Object.entries(assignments)
    .filter(([, a]) => a.currentRole === slotRole)
    .map(([u]) => u)

  if (slotRole === 'werewolf' || slotRole === 'mason' || slotRole === 'minion') {
    return uids
  }
  return uids.length ? [uids[0]!] : []
}

export function findNextNightSlotIndex(
  fromIndex: number,
  assignments: Record<string, Assignment>,
): number | null {
  for (let i = fromIndex; i < NIGHT_SCHEDULE.length; i++) {
    const role = NIGHT_SCHEDULE[i]!
    const actors = getActorsForNightSlot(role, assignments)
    if (actors.length > 0) return i
  }
  return null
}
