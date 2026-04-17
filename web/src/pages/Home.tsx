import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/useAuth'
import { joinRoom } from '../services/roomService'
import { toUserMessage } from '../utils/userFacingError'

const STORAGE_KEY = 'onuw_display_name'
const RECENT_ROOM_KEY = 'onuw_recent_room'

function loadName(): string {
  try {
    const s = localStorage.getItem(STORAGE_KEY)
    if (s?.trim()) return s.trim()
  } catch {
    /* ignore */
  }
  return '玩家'
}

export function Home() {
  const navigate = useNavigate()
  const { user, loading } = useAuth()
  const [name, setName] = useState(loadName)
  const [roomCode, setRoomCode] = useState('')
  const [recentRoom, setRecentRoom] = useState<string | null>(() => {
    try {
      return localStorage.getItem(RECENT_ROOM_KEY)
    } catch {
      return null
    }
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, name)
    } catch {
      /* ignore */
    }
  }, [name])

  function handleCreate() {
    if (!user) return
    setError(null)
    navigate('/create')
  }

  async function handleJoin() {
    if (!user) return
    const code = roomCode.trim().toUpperCase()
    if (!code) {
      setError('请输入房间码')
      return
    }
    setError(null)
    setBusy(true)
    try {
      await joinRoom(code, name.trim() || '玩家')
      try {
        localStorage.setItem(RECENT_ROOM_KEY, code)
        setRecentRoom(code)
      } catch {
        /* ignore */
      }
      navigate(`/room/${code}`)
    } catch (e) {
      setError(toUserMessage(e, '加入失败'))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="page">
        <p className="muted">正在登录…</p>
      </div>
    )
  }

  return (
    <div className="page">
      <header className="header">
        <h1>一夜狼</h1>
        <p className="muted">朋友局 · 匿名房间</p>
      </header>

      <label className="field">
        <span>你的昵称</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={20}
          placeholder="例如：Alice"
          autoComplete="nickname"
        />
      </label>

      <div className="card">
        <h2>创建房间</h2>
        <p className="muted">进入配置页：选择人数与牌组。</p>
        <button type="button" className="primary" disabled={busy} onClick={handleCreate}>
          创建房间
        </button>
      </div>

      <div className="card">
        <h2>加入房间</h2>
        <label className="field">
          <span>房间码</span>
          <input
            value={roomCode}
            onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
            maxLength={8}
            placeholder="6 位字母数字"
            inputMode="text"
            autoCapitalize="characters"
          />
        </label>
        <button type="button" className="secondary" disabled={busy} onClick={handleJoin}>
          {busy ? '请稍候…' : '加入'}
        </button>
      </div>

      {recentRoom ? (
        <div className="card">
          <h2>回到最近一局</h2>
          <p className="muted">上次进入：{recentRoom}</p>
          <button type="button" className="secondary" disabled={busy} onClick={() => navigate(`/room/${recentRoom}`)}>
            继续
          </button>
        </div>
      ) : null}

      {error ? <p className="error">{error}</p> : null}
    </div>
  )
}
