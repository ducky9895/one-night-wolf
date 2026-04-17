import * as admin from 'firebase-admin'
import { onSchedule } from 'firebase-functions/v2/scheduler'
import { onCall } from 'firebase-functions/v2/https'
import { onDocumentWritten } from 'firebase-functions/v2/firestore'
import { Timestamp, FieldValue } from 'firebase-admin/firestore'

import { applyNightStep, slotNeedsPlayerIntent, type NightIntent } from './game/nightActions'
import { findNextNightSlotIndex, getActorsForNightSlot, type Assignment } from './game/nightSchedule'
import { NIGHT_SCHEDULE, type RoleId } from './game/roles'

admin.initializeApp()

const NIGHT_STEP_MS = 30_000

function computeNightActionUid(slotIndex: number, assignments: Record<string, Assignment>): string | null {
  const slotRole = NIGHT_SCHEDULE[slotIndex]!
  const actorsForStep = getActorsForNightSlot(slotRole, assignments)
  const needs = slotNeedsPlayerIntent(
    slotRole,
    slotRole === 'werewolf' ? actorsForStep.length : actorsForStep.length > 0 ? 1 : 0,
  )
  if (!needs) return null
  return actorsForStep[0] ?? null
}

function defaultIntent(args: {
  slotRole: RoleId
  primaryActor: string | null
  assignments: Record<string, Assignment>
}): NightIntent | null {
  const { slotRole, primaryActor, assignments } = args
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

async function applyNightForRoom(args: { roomId: string; requireTimeout: boolean }) {
  const { roomId, requireTimeout } = args
  const db = admin.firestore()
  const roomRef = db.collection('rooms').doc(roomId)

  await db.runTransaction(async (tx) => {
    const roomSnap = await tx.get(roomRef)
    if (!roomSnap.exists) return
    const room = roomSnap.data() as any
    if (room.gamePhase !== 'night') return
    const slotIndex: number | null | undefined = room.nightSlotIndex
    const startedAt: admin.firestore.Timestamp | null | undefined = room.nightStepStartedAt
    if (slotIndex === null || slotIndex === undefined) return
    if (!startedAt) return

    const startedMs = startedAt.toMillis()
    if (requireTimeout && Date.now() - startedMs < NIGHT_STEP_MS) return

    const slotRole = NIGHT_SCHEDULE[slotIndex]!

    const aCol = roomRef.collection('assignments')
    const aSnap = await tx.get(aCol)
    const assignments: Record<string, Assignment> = {}
    aSnap.forEach((d) => {
      const x = d.data() as { initialRole: string; currentRole: string }
      assignments[d.id] = { initialRole: x.initialRole as RoleId, currentRole: x.currentRole as RoleId }
    })

    const hsRef = roomRef.collection('hostState').doc('state')
    const hsSnap = await tx.get(hsRef)
    if (!hsSnap.exists) return
    const center = (hsSnap.data() as { center: string[] }).center as [RoleId, RoleId, RoleId]

    const pSnap = await tx.get(roomRef.collection('players'))
    const nameByUid: Record<string, string> = {}
    pSnap.forEach((d) => {
      nameByUid[d.id] = (d.data() as { name: string }).name
    })

    const actorsForStep = getActorsForNightSlot(slotRole, assignments)
    const primaryActor = actorsForStep[0] ?? null
    const needs = slotNeedsPlayerIntent(
      slotRole,
      slotRole === 'werewolf' ? actorsForStep.length : actorsForStep.length > 0 ? 1 : 0,
    )

    let intent: NightIntent | null = null
    if (needs && primaryActor) {
      const piRef = roomRef.collection('pendingIntent').doc(primaryActor)
      const piSnap = await tx.get(piRef)
      if (!piSnap.exists) {
        intent = defaultIntent({ slotRole, primaryActor, assignments })
      } else {
        const d = piSnap.data() as { nightSlotIndex: number; payload: NightIntent }
        if (d.nightSlotIndex === slotIndex) {
          intent = d.payload
        } else {
          // expired; ignore and fall back to default
          intent = defaultIntent({ slotRole, primaryActor, assignments })
        }
        tx.delete(piRef)
      }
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

    // write assignments
    for (const [uid, as] of Object.entries(applied.assignments)) {
      tx.set(aCol.doc(uid), { initialRole: as.initialRole, currentRole: as.currentRole }, { merge: true })
    }

    tx.set(hsRef, { center: applied.center }, { merge: true })

    for (const [uid, lines] of Object.entries(applied.messages)) {
      const pref = roomRef.collection('private').doc(uid)
      tx.set(
        pref,
        {
          nightLines: FieldValue.arrayUnion(...lines),
          updatedAt: Timestamp.now(),
        },
        { merge: true },
      )
    }

    const nextIndex = findNextNightSlotIndex(slotIndex + 1, applied.assignments)
    if (nextIndex === null) {
      tx.update(roomRef, {
        gamePhase: 'day',
        dayStage: 'discussion',
        talkRound: 1,
        // talkSpeakerUid/talkDirection 仍由客户端房主点击推进/开始投票逻辑负责；
        // 这里不强行指定，避免与现有白天流程冲突。
        nightSlotIndex: null,
        nightActionUid: null,
        nightStepStartedAt: null,
        updatedAt: Timestamp.now(),
      })
    } else {
      tx.update(roomRef, {
        nightSlotIndex: nextIndex,
        nightActionUid: computeNightActionUid(nextIndex, applied.assignments),
        nightStepStartedAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      })
    }
  })
}

// 定时扫：超时就推进（云端兜底；调度最小粒度可能受平台限制）
export const nightTick = onSchedule('every 1 minutes', async () => {
  const db = admin.firestore()
  const cutoff = Timestamp.fromMillis(Date.now() - NIGHT_STEP_MS)
  const snap = await db
    .collection('rooms')
    .where('gamePhase', '==', 'night')
    .where('nightStepStartedAt', '<=', cutoff)
    .get()

  await Promise.all(snap.docs.map((d) => applyNightForRoom({ roomId: d.id, requireTimeout: true })))
})

// 任意在线玩家可调用：到点/已提交即可推进
export const nightAdvance = onCall(async (req) => {
  const uid = req.auth?.uid
  const roomId = (req.data as any)?.roomId as string | undefined
  if (!uid) throw new Error('unauthenticated')
  if (!roomId) throw new Error('invalid-argument')

  const db = admin.firestore()
  const playerSnap = await db.collection('rooms').doc(roomId).collection('players').doc(uid).get()
  if (!playerSnap.exists) throw new Error('permission-denied')

  await applyNightForRoom({ roomId, requireTimeout: true })
  return { ok: true }
})

// 玩家提交意图后：立刻推进（不等 30s）
export const onNightIntentWrite = onDocumentWritten('rooms/{roomId}/pendingIntent/{uid}', async (event) => {
  const roomId = event.params.roomId as string
  const uid = event.params.uid as string
  const after = event.data?.after
  if (!after?.exists) return

  const db = admin.firestore()
  const roomRef = db.collection('rooms').doc(roomId)
  const roomSnap = await roomRef.get()
  if (!roomSnap.exists) return
  const room = roomSnap.data() as any
  if (room.gamePhase !== 'night') return
  if (room.nightActionUid !== uid) return
  const slotIndex: number | null | undefined = room.nightSlotIndex
  if (slotIndex === null || slotIndex === undefined) return

  const d = after.data() as { nightSlotIndex: number }
  if (d.nightSlotIndex !== slotIndex) return

  await applyNightForRoom({ roomId, requireTimeout: false })
})
