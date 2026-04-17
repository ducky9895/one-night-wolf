import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../contexts/useAuth'
import { GameFlow } from '../components/GameFlow'
import { toUserMessage } from '../utils/userFacingError'
import {
  beginGame,
  hostFillBots,
  joinRoom,
  leaveRoom,
  sitDown,
  standUp,
  subscribePlayers,
  subscribeRoom,
  updatePlayerName,
} from '../services/roomService'
import type { PlayerDoc, RoomDoc } from '../types'

const STORAGE_KEY = 'onuw_display_name'

export function Lobby() {
  const { roomId = '' } = useParams()
  const navigate = useNavigate()
  const { user, loading } = useAuth()
  const [room, setRoom] = useState<RoomDoc | null | undefined>(undefined)
  const [players, setPlayers] = useState<Record<string, PlayerDoc>>({})
  const [nameDraft, setName] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY)?.trim() || '玩家'
    } catch {
      return '玩家'
    }
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const uid = user?.uid

  useEffect(() => {
    if (!roomId) return
    const unsubRoom = subscribeRoom(roomId, setRoom)
    const unsubPlayers = subscribePlayers(roomId, setPlayers)
    return () => {
      unsubRoom()
      unsubPlayers()
    }
  }, [roomId])

  const selfInRoom = uid ? Boolean(players[uid]) : false
  const isHost = uid && room ? room.hostUid === uid : false

  const sortedPlayers = useMemo(() => {
    return Object.entries(players).sort((a, b) => {
      const ta = a[1].joinedAt?.toMillis?.() ?? 0
      const tb = b[1].joinedAt?.toMillis?.() ?? 0
      return ta - tb
    })
  }, [players])

  const seatCount = room?.maxPlayers ?? sortedPlayers.length
  const seatToUid = useMemo(() => {
    const m = new Map<number, string>()
    for (const [id, p] of Object.entries(players)) {
      if (typeof p.seat === 'number') m.set(p.seat, id)
    }
    return m
  }, [players])

  const mySeat = uid ? players[uid]?.seat ?? null : null

  async function handleJoinRoom() {
    if (!roomId) return
    setError(null)
    setBusy(true)
    try {
      await joinRoom(roomId, nameDraft.trim() || '玩家')
      try {
        localStorage.setItem(STORAGE_KEY, nameDraft.trim() || '玩家')
      } catch {
        /* ignore */
      }
    } catch (e) {
      setError(toUserMessage(e, '加入失败'))
    } finally {
      setBusy(false)
    }
  }

  async function saveName() {
    if (!roomId || !uid) return
    setError(null)
    setBusy(true)
    try {
      await updatePlayerName(roomId, nameDraft.trim() || '玩家')
      try {
        localStorage.setItem(STORAGE_KEY, nameDraft.trim() || '玩家')
      } catch {
        /* ignore */
      }
    } catch (e) {
      setError(toUserMessage(e, '保存失败'))
    } finally {
      setBusy(false)
    }
  }

  async function handleStart() {
    if (!roomId) return
    setError(null)
    setBusy(true)
    try {
      await beginGame(roomId)
    } catch (e) {
      setError(toUserMessage(e, '无法开始'))
    } finally {
      setBusy(false)
    }
  }

  async function copyLink() {
    const url = `${window.location.origin}/room/${roomId}`
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('无法复制链接')
    }
  }

  if (loading || room === undefined) {
    return (
      <div className="page">
        <p className="muted">加载中…</p>
      </div>
    )
  }

  if (!roomId || room === null) {
    return (
      <div className="page">
        <p className="error">房间不存在</p>
        <Link to="/">返回首页</Link>
      </div>
    )
  }

  const canJoin = room.state === 'lobby' && uid && !selfInRoom

  return (
    <div className="page">
      <header className="header">
        <h1>房间 {roomId}</h1>
        <p className="muted">
          状态：{room.state === 'lobby' ? '大厅' : room.state === 'playing' ? '游戏中' : '已结束'}
        </p>
      </header>

      {canJoin ? (
        <div className="card">
          <h2>加入本房间</h2>
          <label className="field">
            <span>昵称</span>
            <input
              value={nameDraft}
              onChange={(e) => setName(e.target.value)}
              maxLength={20}
            />
          </label>
          <button type="button" className="primary" disabled={busy} onClick={handleJoinRoom}>
            {busy ? '请稍候…' : '加入房间'}
          </button>
        </div>
      ) : null}

      {uid && selfInRoom ? (
        <div className="card">
          <h2>你的昵称</h2>
          <div className="row">
            <input
              value={nameDraft}
              onChange={(e) => setName(e.target.value)}
              maxLength={20}
            />
            <button type="button" className="secondary" disabled={busy} onClick={saveName}>
              保存
            </button>
          </div>
          {room?.state === 'lobby' ? (
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={async () => {
                setError(null)
                setBusy(true)
                try {
                  await leaveRoom(roomId)
                } catch (e) {
                  setError(toUserMessage(e, '无法退出房间'))
                } finally {
                  setBusy(false)
                }
              }}
            >
              退出房间
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="card">
        <div className="row spread">
          <h2>座位 ({seatCount})</h2>
          {room.state === 'lobby' ? (
            <button type="button" className="ghost" onClick={copyLink}>
              {copied ? '已复制链接' : '复制邀请链接'}
            </button>
          ) : null}
        </div>
        <ul className="player-list">
          {Array.from({ length: seatCount }, (_, i) => i + 1).map((seatNo) => {
            const pid = seatToUid.get(seatNo) ?? null
            const p = pid ? players[pid] : null
            const isMe = Boolean(uid && pid === uid)
            const canSit = uid && (mySeat === null || mySeat === undefined) && !pid
            const canMove = uid && isMe === false && pid === null
            return (
              <li key={seatNo}>
                <span className="name">
                  座位 {seatNo}：{p ? p.name : <span className="muted">空</span>}
                </span>
                {pid && room.hostUid === pid ? <span className="badge">房主</span> : null}
                {pid && players[pid!]?.isBot ? <span className="badge muted">机器人</span> : null}
                {isMe ? <span className="badge muted">你</span> : null}
                {room.state === 'lobby' && canSit ? (
                  <button type="button" className="ghost" disabled={busy} onClick={async () => {
                    setError(null); setBusy(true)
                    try { await sitDown(roomId, seatNo) } catch (e) { setError(toUserMessage(e, '无法入座')) }
                    finally { setBusy(false) }
                  }}>
                    坐下
                  </button>
                ) : null}
                {room.state === 'lobby' && canMove ? (
                  <button type="button" className="ghost" disabled={busy} onClick={async () => {
                    setError(null); setBusy(true)
                    try { await sitDown(roomId, seatNo) } catch (e) { setError(toUserMessage(e, '无法换座')) }
                    finally { setBusy(false) }
                  }}>
                    换到这里
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>

        {room.state === 'lobby' && uid && selfInRoom ? (
          <div className="row">
            <button type="button" className="secondary" disabled={busy || mySeat === null} onClick={async () => {
              setError(null); setBusy(true)
              try { await standUp(roomId) } catch (e) { setError(toUserMessage(e, '无法起立')) }
              finally { setBusy(false) }
            }}>
              起立
            </button>
            <span className="muted">你的座位：{typeof mySeat === 'number' ? mySeat : '未入座'}</span>
          </div>
        ) : null}
      </div>

      {room.state === 'lobby' && isHost ? (
        <div className="card">
          <h2>房主</h2>
          <p className="muted">开始后将进入发牌与夜晚流程。</p>
          <div className="row">
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={() => {
                setError(null)
                navigate(`/create?roomId=${roomId}`)
              }}
            >
              修改配置
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={async () => {
              setError(null); setBusy(true)
              try { await hostFillBots(roomId) } catch (e) { setError(toUserMessage(e, '无法添加机器人')) }
              finally { setBusy(false) }
            }}>
              模拟开局（添加机器人）
            </button>
            <button type="button" className="primary" disabled={busy} onClick={handleStart}>
              {busy ? '请稍候…' : '开始游戏'}
            </button>
          </div>
        </div>
      ) : null}

      {room.state === 'playing' && uid && selfInRoom ? (
        <GameFlow roomId={roomId} room={room} players={players} uid={uid} isHost={Boolean(isHost)} />
      ) : null}

      <p className="footer-links">
        <Link to="/">← 首页</Link>
      </p>

      {error ? <p className="error">{error}</p> : null}
    </div>
  )
}
