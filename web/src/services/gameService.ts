import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'
import { applyNightStep, slotNeedsPlayerIntent, type NightIntent } from '../game/nightActions'
import type { Assignment } from '../game/nightSchedule'
import { NIGHT_SCHEDULE, type RoleId } from '../game/roles'

function computeNightActionUid(slotIndex: number, assignments: Record<string, Assignment>): string | null {
  const slotRole = NIGHT_SCHEDULE[slotIndex]!
  const fullActors = Object.entries(assignments)
    .filter(([, a]) => a.currentRole === slotRole)
    .map(([u]) => u)
  const actorsForStep =
    slotRole === 'werewolf' || slotRole === 'mason' || slotRole === 'minion'
      ? fullActors
      : fullActors.length
        ? [fullActors[0]!]
        : []
  const needs = slotNeedsPlayerIntent(
    slotRole,
    slotRole === 'werewolf' ? actorsForStep.length : actorsForStep.length > 0 ? 1 : 0,
  )
  if (!needs) return null
  return actorsForStep[0] ?? null
}
import { shuffle } from '../game/shuffle'
import { computeWin } from '../game/winLogic'
import { applyHunterChain, deathsFromTally, tallyVotes } from '../game/vote'
import { auth, db } from '../firebase'
import type { DayStage, GamePhase, RoomDoc, TalkDirection } from '../types'

const NIGHT_STEP_MS = 15_000

// (旧实现遗留) fetchPlayerOrder 不再需要；夜晚按角色步骤推进，无需玩家顺序。

function randomPick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!
}

function randomDirection(): TalkDirection {
  return Math.random() < 0.5 ? 'cw' : 'ccw'
}

function nextSpeaker(args: {
  playerUids: string[]
  current: string
  direction: TalkDirection
}): string {
  const { playerUids, current, direction } = args
  const idx = playerUids.indexOf(current)
  if (idx < 0) return playerUids[0]!
  const delta = direction === 'cw' ? 1 : -1
  const next = (idx + delta + playerUids.length) % playerUids.length
  return playerUids[next]!
}

export function subscribeAssignment(roomId: string, uid: string, cb: (a: Assignment | null) => void) {
  return onSnapshot(doc(db, 'rooms', roomId, 'assignments', uid), (snap) => {
    if (!snap.exists()) {
      cb(null)
      return
    }
    const d = snap.data() as { initialRole: string; currentRole: string }
    cb({
      initialRole: d.initialRole as RoleId,
      currentRole: d.currentRole as RoleId,
    })
  })
}

export function subscribeAssignmentsMap(
  roomId: string,
  cb: (m: Record<string, Assignment>) => void,
) {
  return onSnapshot(collection(db, 'rooms', roomId, 'assignments'), (snap) => {
    const m: Record<string, Assignment> = {}
    snap.forEach((d) => {
      const x = d.data() as { initialRole: string; currentRole: string }
      m[d.id] = {
        initialRole: x.initialRole as RoleId,
        currentRole: x.currentRole as RoleId,
      }
    })
    cb(m)
  })
}

export function subscribeHostCenter(
  roomId: string,
  cb: (center: [RoleId, RoleId, RoleId] | null) => void,
) {
  return onSnapshot(doc(db, 'rooms', roomId, 'hostState', 'state'), (snap) => {
    if (!snap.exists()) {
      cb(null)
      return
    }
    const d = snap.data() as { center: string[] }
    const c = d.center as RoleId[]
    if (c?.length === 3) cb([c[0]!, c[1]!, c[2]!])
    else cb(null)
  })
}

export function subscribePrivateDoc(
  roomId: string,
  uid: string,
  cb: (data: { nightLines?: string[] } | null) => void,
) {
  return onSnapshot(doc(db, 'rooms', roomId, 'private', uid), (snap) => {
    if (!snap.exists()) {
      cb(null)
      return
    }
    cb(snap.data() as { nightLines?: string[] })
  })
}

export function subscribePendingIntent(
  roomId: string,
  uid: string,
  cb: (intent: { nightSlotIndex: number; payload: NightIntent } | null) => void,
) {
  return onSnapshot(doc(db, 'rooms', roomId, 'pendingIntent', uid), (snap) => {
    if (!snap.exists()) {
      cb(null)
      return
    }
    const d = snap.data() as { nightSlotIndex: number; payload: NightIntent }
    cb({ nightSlotIndex: d.nightSlotIndex, payload: d.payload })
  })
}

export async function hostDeal(roomId: string, roles: RoleId[], playerUids: string[]) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  const roomSnap = await getDoc(doc(db, 'rooms', roomId))
  if (!roomSnap.exists()) throw new Error('Room not found')
  const room = roomSnap.data() as RoomDoc
  if (room.hostUid !== uid) throw new Error('Only host can deal')
  const n = playerUids.length
  if (n < 1) throw new Error('至少需要 1 名玩家')
  if (roles.length !== n + 3) throw new Error(`需要 ${n + 3} 张身份牌`)

  const shuffled = shuffle(roles)
  const batch = writeBatch(db)

  for (let i = 0; i < n; i++) {
    const r = shuffled[i]!
    const p = playerUids[i]!
    batch.set(doc(db, 'rooms', roomId, 'assignments', p), {
      initialRole: r,
      currentRole: r,
    })
  }
  const center = [shuffled[n]!, shuffled[n + 1]!, shuffled[n + 2]!] as [RoleId, RoleId, RoleId]
  batch.set(doc(db, 'rooms', roomId, 'hostState', 'state'), { center })

  const temp: Record<string, Assignment> = {}
  for (let i = 0; i < n; i++) {
    const r = shuffled[i]!
    const p = playerUids[i]!
    temp[p] = { initialRole: r, currentRole: r }
  }
  // 夜晚按固定角色顺序逐步执行（即使该步骤无人拥有该角色，也会空执行并等待 30s 自动推进）
  batch.update(doc(db, 'rooms', roomId), {
    gamePhase: 'night' as GamePhase,
    nightSlotIndex: 0,
    nightActionUid: computeNightActionUid(0, temp),
    nightStepStartedAt: serverTimestamp(),
    nightStepResolvedAt: null,
    updatedAt: serverTimestamp(),
  })

  await batch.commit()
}

export async function submitNightIntent(roomId: string, nightSlotIndex: number, payload: NightIntent) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  await setDoc(doc(db, 'rooms', roomId, 'pendingIntent', uid), {
    nightSlotIndex,
    payload,
    updatedAt: serverTimestamp(),
  })
}

export async function clearMyPendingIntent(roomId: string) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  await deleteDoc(doc(db, 'rooms', roomId, 'pendingIntent', uid))
}

export async function hostApplyNightStep(roomId: string) {
  // Backward compat: advance step (15s) with apply if needed.
  return await hostAdvanceNightStep(roomId)
}

export async function hostResolveNightStep(roomId: string) {
  const hostUid = auth.currentUser?.uid
  if (!hostUid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const roomSnap = await getDoc(roomRef)
  if (!roomSnap.exists()) throw new Error('Room not found')
  const room = roomSnap.data() as RoomDoc
  if (room.hostUid !== hostUid) throw new Error('Only host')
  if (room.gamePhase !== 'night') throw new Error('Not night phase')
  const slotIndex = room.nightSlotIndex
  if (slotIndex === undefined || slotIndex === null) throw new Error('No night slot')
  if (room.nightStepResolvedAt) return

  const slotRole = NIGHT_SCHEDULE[slotIndex]!

  const aSnap = await getDocs(collection(db, 'rooms', roomId, 'assignments'))
  const assignments: Record<string, Assignment> = {}
  aSnap.forEach((d) => {
    const x = d.data() as { initialRole: string; currentRole: string }
    assignments[d.id] = {
      initialRole: x.initialRole as RoleId,
      currentRole: x.currentRole as RoleId,
    }
  })

  const hs = await getDoc(doc(db, 'rooms', roomId, 'hostState', 'state'))
  if (!hs.exists()) throw new Error('Missing center')
  const centerData = hs.data() as { center: string[] }
  const center = centerData.center as [RoleId, RoleId, RoleId]

  const nameSnap = await getDocs(collection(db, 'rooms', roomId, 'players'))
  const nameByUid: Record<string, string> = {}
  nameSnap.forEach((d) => {
    nameByUid[d.id] = (d.data() as { name: string }).name
  })

  const fullActors = Object.entries(assignments)
    .filter(([, a]) => a.currentRole === slotRole)
    .map(([u]) => u)
  const actorsForStep =
    slotRole === 'werewolf' || slotRole === 'mason' || slotRole === 'minion'
      ? fullActors
      : fullActors.length
        ? [fullActors[0]!]
        : []
  const primaryActor = actorsForStep[0] ?? null
  const needs = slotNeedsPlayerIntent(
    slotRole,
    slotRole === 'werewolf' ? actorsForStep.length : actorsForStep.length > 0 ? 1 : 0,
  )

  let intent: NightIntent | null = null
  if (needs && primaryActor) {
    const pi = await getDoc(doc(db, 'rooms', roomId, 'pendingIntent', primaryActor))
    if (!pi.exists()) throw new Error('等待玩家操作')
    const d = pi.data() as { nightSlotIndex: number; payload: NightIntent }
    if (d.nightSlotIndex !== slotIndex) throw new Error('步骤已过期，请重试')
    intent = d.payload
  }

  const applied = applyNightStep({
    slotRole,
    actorUids: actorsForStep,
    intent,
    assignments,
    center,
    nameByUid,
    primaryActor,
  })

  const batch = writeBatch(db)
  for (const [pid, as] of Object.entries(applied.assignments)) {
    batch.set(
      doc(db, 'rooms', roomId, 'assignments', pid),
      { initialRole: as.initialRole, currentRole: as.currentRole },
      { merge: true },
    )
  }
  batch.set(doc(db, 'rooms', roomId, 'hostState', 'state'), { center: applied.center }, { merge: true })
  for (const [pid, lines] of Object.entries(applied.messages)) {
    batch.set(
      doc(db, 'rooms', roomId, 'private', pid),
      { nightLines: arrayUnion(...lines), updatedAt: serverTimestamp() },
      { merge: true },
    )
  }
  if (needs && primaryActor) {
    batch.delete(doc(db, 'rooms', roomId, 'pendingIntent', primaryActor))
  }
  // Mark resolved; hide form by clearing nightActionUid.
  batch.update(roomRef, {
    nightStepResolvedAt: serverTimestamp(),
    nightActionUid: null,
    updatedAt: serverTimestamp(),
  })
  await batch.commit()
}

export async function hostAdvanceNightStep(roomId: string) {
  const hostUid = auth.currentUser?.uid
  if (!hostUid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const roomSnap = await getDoc(roomRef)
  if (!roomSnap.exists()) throw new Error('Room not found')
  const room = roomSnap.data() as RoomDoc
  if (room.hostUid !== hostUid) throw new Error('Only host')
  if (room.gamePhase !== 'night') throw new Error('Not night phase')
  const slotIndex = room.nightSlotIndex
  if (slotIndex === undefined || slotIndex === null) throw new Error('No night slot')
  const aSnap = await getDocs(collection(db, 'rooms', roomId, 'assignments'))
  const assignments: Record<string, Assignment> = {}
  aSnap.forEach((d) => {
    const x = d.data() as { initialRole: string; currentRole: string }
    assignments[d.id] = {
      initialRole: x.initialRole as RoleId,
      currentRole: x.currentRole as RoleId,
    }
  })
  const slotRole = NIGHT_SCHEDULE[slotIndex]!

  const hs = await getDoc(doc(db, 'rooms', roomId, 'hostState', 'state'))
  if (!hs.exists()) throw new Error('Missing center')
  const centerData = hs.data() as { center: string[] }
  const center = centerData.center as [RoleId, RoleId, RoleId]

  const nameSnap = await getDocs(collection(db, 'rooms', roomId, 'players'))
  const nameByUid: Record<string, string> = {}
  nameSnap.forEach((d) => {
    nameByUid[d.id] = (d.data() as { name: string }).name
  })

  const fullActors = Object.entries(assignments)
    .filter(([, a]) => a.currentRole === slotRole)
    .map(([u]) => u)
  const actorsForStep =
    slotRole === 'werewolf' || slotRole === 'mason' || slotRole === 'minion'
      ? fullActors
      : fullActors.length
        ? [fullActors[0]!]
        : []
  const primaryActor = actorsForStep[0] ?? null
  const needs = slotNeedsPlayerIntent(
    slotRole,
    slotRole === 'werewolf' ? actorsForStep.length : actorsForStep.length > 0 ? 1 : 0,
  )

  const startedMs = room.nightStepStartedAt?.toMillis?.() ?? null
  const timedOut = startedMs !== null ? Date.now() - startedMs >= NIGHT_STEP_MS : false
  if (!timedOut) throw new Error('未到超时时间')

  function defaultIntent(): NightIntent | null {
    if (!primaryActor) return null
    const otherIds = Object.keys(assignments)
      .filter((u) => u !== primaryActor)
      .sort()
    const a = otherIds[0]
    const b = otherIds[1]
    switch (slotRole) {
      case 'doppelganger':
        return a ? { kind: 'doppelganger', targetUid: a } : null
      case 'werewolf':
        return { kind: 'werewolf_center', index: 0 }
      case 'seer':
        return { kind: 'seer_center', a: 0, b: 1 }
      case 'robber':
        return { kind: 'robber', targetUid: null }
      case 'troublemaker':
        return a && b ? { kind: 'troublemaker', a, b } : null
      case 'drunk':
        return { kind: 'drunk', centerIndex: 0 }
      default:
        return null
    }
  }

  let applied:
    | {
        assignments: Record<string, Assignment>
        center: [RoleId, RoleId, RoleId]
        messages: Record<string, string[]>
      }
    | null = null

  // If not resolved yet, resolve now (using pendingIntent if present, otherwise default).
  if (!room.nightStepResolvedAt) {
    let intent: NightIntent | null = null
    if (needs && primaryActor) {
      const pi = await getDoc(doc(db, 'rooms', roomId, 'pendingIntent', primaryActor))
      if (!pi.exists()) {
        intent = defaultIntent()
      } else {
        const d = pi.data() as { nightSlotIndex: number; payload: NightIntent }
        if (d.nightSlotIndex !== slotIndex) throw new Error('步骤已过期，请重试')
        intent = d.payload
      }
    }
    applied = applyNightStep({
      slotRole,
      actorUids: actorsForStep,
      intent,
      assignments,
      center,
      nameByUid,
      primaryActor,
    })
  }
  const effective = applied ?? { assignments, center, messages: {} }

  const batch = writeBatch(db)

  for (const [pid, as] of Object.entries(effective.assignments)) {
    batch.set(
      doc(db, 'rooms', roomId, 'assignments', pid),
      { initialRole: as.initialRole, currentRole: as.currentRole },
      { merge: true },
    )
  }
  batch.set(
    doc(db, 'rooms', roomId, 'hostState', 'state'),
    { center: effective.center },
    { merge: true },
  )

  for (const [pid, lines] of Object.entries(effective.messages)) {
    const pref = doc(db, 'rooms', roomId, 'private', pid)
    batch.set(
      pref,
      {
        nightLines: arrayUnion(...lines),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    )
  }

  if (needs && primaryActor) {
    batch.delete(doc(db, 'rooms', roomId, 'pendingIntent', primaryActor))
  }

  const nextIndex = slotIndex + 1
  if (nextIndex >= NIGHT_SCHEDULE.length) {
    const playerUids = Object.keys(effective.assignments).sort()
    const firstSpeaker = playerUids.length ? randomPick(playerUids) : null
    const dir = randomDirection()
    batch.update(roomRef, {
      gamePhase: 'day' as GamePhase,
      dayStage: 'discussion' as DayStage,
      talkRound: 1,
      talkSpeakerUid: firstSpeaker,
      talkDirection: dir,
      nightSlotIndex: null,
      nightActionUid: null,
      nightStepStartedAt: null,
      nightStepResolvedAt: null,
      updatedAt: serverTimestamp(),
    })
  } else {
    batch.update(roomRef, {
      nightSlotIndex: nextIndex,
      nightActionUid: computeNightActionUid(nextIndex, effective.assignments),
      nightStepStartedAt: serverTimestamp(),
      nightStepResolvedAt: null,
      updatedAt: serverTimestamp(),
    })
  }

  await batch.commit()
}

export function subscribeVotes(
  roomId: string,
  cb: (votes: Record<string, string>) => void,
) {
  return onSnapshot(collection(db, 'rooms', roomId, 'votes'), (snap) => {
    const out: Record<string, string> = {}
    snap.forEach((d) => {
      const x = d.data() as { targetUid: string }
      out[d.id] = x.targetUid
    })
    cb(out)
  })
}

export async function submitVote(roomId: string, targetUid: string) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const roomSnap = await getDoc(roomRef)
  if (!roomSnap.exists()) throw new Error('Room not found')
  const room = roomSnap.data() as RoomDoc
  if (room.gamePhase !== 'day') throw new Error('不是白天投票阶段')
  if (room.dayStage !== 'voting') throw new Error('当前不在投票环节')
  await setDoc(doc(db, 'rooms', roomId, 'votes', uid), { targetUid, updatedAt: serverTimestamp() }, { merge: true })
}

export async function hostFinishToReveal(roomId: string) {
  const hostUid = auth.currentUser?.uid
  if (!hostUid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const roomSnap = await getDoc(roomRef)
  if (!roomSnap.exists()) throw new Error('Room not found')
  const room = roomSnap.data() as RoomDoc
  if (room.hostUid !== hostUid) throw new Error('Only host')
  if (room.gamePhase !== 'day') throw new Error('Not day')

  const aSnap = await getDocs(collection(db, 'rooms', roomId, 'assignments'))
  const finalRoleByUid: Record<string, RoleId> = {}
  const playerUids: string[] = []
  aSnap.forEach((d) => {
    const x = d.data() as { currentRole: string }
    finalRoleByUid[d.id] = x.currentRole as RoleId
    playerUids.push(d.id)
  })

  const vSnap = await getDocs(collection(db, 'rooms', roomId, 'votes'))
  const votes: Record<string, string> = {}
  vSnap.forEach((d) => {
    votes[d.id] = (d.data() as { targetUid: string }).targetUid
  })
  const tally = tallyVotes(votes)
  const deathsInitial = deathsFromTally(playerUids, tally)

  const deadAfterHunter = applyHunterChain({
    initialDead: deathsInitial,
    votes,
    finalRoleByUid,
  })

  const hasWolf = playerUids.some((u) => finalRoleByUid[u] === 'werewolf')
  const hasMinion = playerUids.some((u) => finalRoleByUid[u] === 'minion')

  let noWolfNoMinion: { tally: Record<string, number>; allWin: boolean } | null = null
  if (!hasWolf && !hasMinion) {
    noWolfNoMinion = {
      tally,
      allWin: deadAfterHunter.length === 0,
    }
  }

  const outcome = computeWin({
    finalRoleByUid,
    deadUids: deadAfterHunter,
    playerUids,
    noWolfNoMinionVote: noWolfNoMinion,
  })

  await updateDoc(roomRef, {
    gamePhase: 'reveal' as GamePhase,
    winnerSummary: outcome.summary,
    updatedAt: serverTimestamp(),
  })
}

export async function hostNextTalk(roomId: string, playerUids: string[]) {
  const hostUid = auth.currentUser?.uid
  if (!hostUid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const snap = await getDoc(roomRef)
  if (!snap.exists()) throw new Error('Room not found')
  const room = snap.data() as RoomDoc
  if (room.hostUid !== hostUid) throw new Error('Only host')
  if (room.gamePhase !== 'day' || room.dayStage !== 'discussion') throw new Error('Not discussion')
  if (!room.talkSpeakerUid || !room.talkDirection || !room.talkRound) throw new Error('Missing talk state')

  const next = nextSpeaker({ playerUids, current: room.talkSpeakerUid, direction: room.talkDirection })
  let round = room.talkRound
  // If we returned to the starting speaker, increment round.
  if (next === room.talkSpeakerUid) round = Math.min(3, round + 1)
  await updateDoc(roomRef, {
    talkSpeakerUid: next,
    talkRound: round,
    updatedAt: serverTimestamp(),
  })
}

export async function hostStartVoting(roomId: string) {
  const hostUid = auth.currentUser?.uid
  if (!hostUid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const snap = await getDoc(roomRef)
  if (!snap.exists()) throw new Error('Room not found')
  const room = snap.data() as RoomDoc
  if (room.hostUid !== hostUid) throw new Error('Only host')
  if (room.gamePhase !== 'day') throw new Error('Not day')
  await updateDoc(roomRef, {
    dayStage: 'voting' as DayStage,
    updatedAt: serverTimestamp(),
  })
}

export async function hostEndGame(roomId: string) {
  const hostUid = auth.currentUser?.uid
  if (!hostUid) throw new Error('Not signed in')
  await updateDoc(doc(db, 'rooms', roomId), {
    state: 'ended',
    gamePhase: 'finished' as GamePhase,
    updatedAt: serverTimestamp(),
  })
}

/** 同一房间开新一局：保留 players，清空上一局数据并回到 setup。 */
export async function hostRestartGame(roomId: string) {
  const hostUid = auth.currentUser?.uid
  if (!hostUid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const roomSnap = await getDoc(roomRef)
  if (!roomSnap.exists()) throw new Error('Room not found')
  const room = roomSnap.data() as RoomDoc
  if (room.hostUid !== hostUid) throw new Error('Only host')

  const batch = writeBatch(db)

  // Clear assignments
  const aSnap = await getDocs(collection(db, 'rooms', roomId, 'assignments'))
  aSnap.forEach((d) => batch.delete(d.ref))

  // Clear hostState
  const hsSnap = await getDocs(collection(db, 'rooms', roomId, 'hostState'))
  hsSnap.forEach((d) => batch.delete(d.ref))

  // Clear pending intents
  const piSnap = await getDocs(collection(db, 'rooms', roomId, 'pendingIntent'))
  piSnap.forEach((d) => batch.delete(d.ref))

  // Clear votes
  const vSnap = await getDocs(collection(db, 'rooms', roomId, 'votes'))
  vSnap.forEach((d) => batch.delete(d.ref))

  // Clear private night logs (keep doc but wipe lines).
  // Host cannot list /private due to rules, so we enumerate players and write directly.
  const playersSnap = await getDocs(collection(db, 'rooms', roomId, 'players'))
  playersSnap.forEach((d) => {
    batch.set(doc(db, 'rooms', roomId, 'private', d.id), { nightLines: [] }, { merge: true })
  })

  batch.update(roomRef, {
    state: 'playing' as const,
    gamePhase: 'setup' as GamePhase,
    dayStage: 'discussion' as DayStage,
    talkRound: null,
    talkSpeakerUid: null,
    talkDirection: null,
    nightActionUid: null,
    nightSlotIndex: null,
    nightStepStartedAt: null,
    nightStepResolvedAt: null,
    winnerSummary: null,
    updatedAt: serverTimestamp(),
  })

  await batch.commit()
}
