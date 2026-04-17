import {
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
import { auth, db } from '../firebase'
import type { GamePhase, PlayerDoc, RoomDoc, RoomState } from '../types'
import type { RoleId } from '../game/roles'

const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

function randomRoomCode(length = 6): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  let s = ''
  for (let i = 0; i < length; i++) {
    s += CODE_CHARS[bytes[i]! % CODE_CHARS.length]
  }
  return s
}

export async function createRoom(args: {
  displayName: string
  maxPlayers: number
  deckRoles: RoleId[]
}): Promise<string> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')

  const { displayName, maxPlayers, deckRoles } = args
  if (maxPlayers < 1 || maxPlayers > 12) throw new Error('人数不合法')
  if (deckRoles.length !== maxPlayers + 3) throw new Error('牌组张数不正确')

  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomRoomCode()
    const roomRef = doc(db, 'rooms', code)
    const snap = await getDoc(roomRef)
    if (snap.exists()) continue

    await setDoc(roomRef, {
      hostUid: uid,
      state: 'lobby' as RoomState,
      maxPlayers,
      deckRoles,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    await setDoc(doc(db, 'rooms', code, 'players', uid), {
      name: displayName,
      joinedAt: serverTimestamp(),
      seat: 1,
      isBot: false,
    })
    return code
  }
  throw new Error('Could not create room')
}

export async function joinRoom(roomId: string, displayName: string): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')

  const roomRef = doc(db, 'rooms', roomId)
  const roomSnap = await getDoc(roomRef)
  if (!roomSnap.exists()) throw new Error('Room not found')
  const data = roomSnap.data() as RoomDoc
  if (data.state !== 'lobby') throw new Error('Game already started')

  const maxPlayers = data.maxPlayers ?? null
  let seat: number | null = null
  if (typeof maxPlayers === 'number' && maxPlayers > 0) {
    const pSnap = await getDocs(collection(db, 'rooms', roomId, 'players'))
    const used = new Set<number>()
    pSnap.forEach((d) => {
      const s = (d.data() as PlayerDoc).seat
      if (typeof s === 'number') used.add(s)
    })
    for (let i = 1; i <= maxPlayers; i++) {
      if (!used.has(i)) {
        seat = i
        break
      }
    }
  }

  await setDoc(
    doc(db, 'rooms', roomId, 'players', uid),
    {
      name: displayName,
      joinedAt: serverTimestamp(),
      seat,
      isBot: false,
    },
    { merge: true },
  )
}

export function subscribeRoom(roomId: string, onData: (room: RoomDoc | null) => void) {
  return onSnapshot(doc(db, 'rooms', roomId), (snap) => {
    onData(snap.exists() ? (snap.data() as RoomDoc) : null)
  })
}

export function subscribePlayers(
  roomId: string,
  onData: (players: Record<string, PlayerDoc>) => void,
) {
  const col = collection(db, 'rooms', roomId, 'players')
  return onSnapshot(col, (snap) => {
    const out: Record<string, PlayerDoc> = {}
    snap.forEach((d) => {
      out[d.id] = d.data() as PlayerDoc
    })
    onData(out)
  })
}

export async function updatePlayerName(roomId: string, name: string) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  await updateDoc(doc(db, 'rooms', roomId, 'players', uid), { name })
}

export async function leaveRoom(roomId: string) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  await deleteDoc(doc(db, 'rooms', roomId, 'players', uid))
}

export async function hostUpdateRoomConfig(roomId: string, args: { maxPlayers: number; deckRoles: RoleId[] }) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const snap = await getDoc(roomRef)
  if (!snap.exists()) throw new Error('Room not found')
  const room = snap.data() as RoomDoc
  if (room.hostUid !== uid) throw new Error('Only host')
  if (room.state !== 'lobby') throw new Error('Game already started')
  if (args.deckRoles.length !== args.maxPlayers + 3) throw new Error('牌组张数不正确')
  await updateDoc(roomRef, {
    maxPlayers: args.maxPlayers,
    deckRoles: args.deckRoles,
    updatedAt: serverTimestamp(),
  })
}

export async function setRoomState(roomId: string, state: RoomState) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  await updateDoc(doc(db, 'rooms', roomId), {
    state,
    updatedAt: serverTimestamp(),
  })
}

export async function standUp(roomId: string) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  await updateDoc(doc(db, 'rooms', roomId, 'players', uid), { seat: null })
}

export async function sitDown(roomId: string, seat: number) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  await updateDoc(doc(db, 'rooms', roomId, 'players', uid), { seat })
}

export async function hostFillBots(roomId: string) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  const roomRef = doc(db, 'rooms', roomId)
  const roomSnap = await getDoc(roomRef)
  if (!roomSnap.exists()) throw new Error('Room not found')
  const room = roomSnap.data() as RoomDoc
  if (room.hostUid !== uid) throw new Error('Only host')
  const maxPlayers = room.maxPlayers ?? null
  if (!maxPlayers) throw new Error('Missing maxPlayers')

  const pSnap = await getDocs(collection(db, 'rooms', roomId, 'players'))
  const usedSeats = new Set<number>()
  const existingBots: string[] = []
  pSnap.forEach((d) => {
    const p = d.data() as PlayerDoc
    if (typeof p.seat === 'number') usedSeats.add(p.seat)
    if (p.isBot) existingBots.push(d.id)
  })

  const batch = writeBatch(db)
  let botIdx = existingBots.length + 1
  for (let s = 1; s <= maxPlayers; s++) {
    if (usedSeats.has(s)) continue
    const botId = `bot_${roomId}_${botIdx++}`
    batch.set(doc(db, 'rooms', roomId, 'players', botId), {
      name: `机器人 ${botIdx - 1}`,
      joinedAt: serverTimestamp(),
      seat: s,
      isBot: true,
    })
  }
  await batch.commit()
}

/** 房主：从大厅进入准备阶段（发牌前）。 */
export async function beginGame(roomId: string) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('Not signed in')
  await updateDoc(doc(db, 'rooms', roomId), {
    state: 'playing' as RoomState,
    gamePhase: 'setup' as GamePhase,
    updatedAt: serverTimestamp(),
  })
}
