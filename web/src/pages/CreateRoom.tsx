import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/useAuth'
import { toUserMessage } from '../utils/userFacingError'
import {
  ROLE_DESC,
  ROLE_ICON,
  ROLE_LABEL,
  defaultRolesForPlayerCount,
  type RoleId,
} from '../game/roles'
import { createRoom, hostUpdateRoomConfig, subscribeRoom } from '../services/roomService'

const STORAGE_KEY = 'onuw_display_name'
const RECENT_ROOM_KEY = 'onuw_recent_room'

type Preset = {
  id: string
  title: string
  maxPlayers: number
  roles: RoleId[]
}

function loadName(): string {
  try {
    const s = localStorage.getItem(STORAGE_KEY)
    if (s?.trim()) return s.trim()
  } catch {
    /* ignore */
  }
  return '玩家'
}

export function CreateRoom() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [sp] = useSearchParams()
  const editRoomId = sp.get('roomId')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [maxPlayers, setMaxPlayers] = useState(5)
  const [showRole, setShowRole] = useState<RoleId | null>(null)

  const defaultRoles = useMemo(() => {
    try {
      return defaultRolesForPlayerCount(maxPlayers)
    } catch {
      return [] as RoleId[]
    }
  }, [maxPlayers])

  const presets: Preset[] = useMemo(() => {
    const mk = (n: number): Preset | null => {
      try {
        return { id: `preset_${n}`, title: `${n} 人标准`, maxPlayers: n, roles: defaultRolesForPlayerCount(n) }
      } catch {
        return null
      }
    }
    return [4, 5, 6, 7, 8].map(mk).filter(Boolean) as Preset[]
  }, [])

  async function confirm(roles: RoleId[]) {
    if (!user) return
    setError(null)
    setBusy(true)
    try {
      if (editRoomId) {
        await hostUpdateRoomConfig(editRoomId, { maxPlayers, deckRoles: roles })
        navigate(`/room/${editRoomId}`)
      } else {
        const code = await createRoom({
          displayName: loadName(),
          maxPlayers,
          deckRoles: roles,
        })
        try {
          localStorage.setItem(RECENT_ROOM_KEY, code)
        } catch {
          /* ignore */
        }
        navigate(`/room/${code}`)
      }
    } catch (e) {
      setError(toUserMessage(e, editRoomId ? '保存失败' : '创建失败'))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!editRoomId) return
    const unsub = subscribeRoom(editRoomId, (room) => {
      if (!room) return
      if (typeof room.maxPlayers === 'number') setMaxPlayers(room.maxPlayers)
    })
    return () => unsub()
  }, [editRoomId])

  return (
    <div className="page">
      <header className="header">
        <h1>{editRoomId ? '修改配置' : '创建房间'}</h1>
        <p className="muted">{editRoomId ? `房间 ${editRoomId}` : '选择人数与牌组配置'}</p>
      </header>

      <div className="card">
        <h2>人数</h2>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {[3, 4, 5, 6, 7, 8].map((n) => (
            <button
              key={n}
              type="button"
              className={n === maxPlayers ? 'primary' : 'secondary'}
              disabled={busy}
              onClick={() => setMaxPlayers(n)}
            >
              {n} 人
            </button>
          ))}
        </div>
        <p className="muted">默认牌组将随人数变化。</p>
      </div>

      <div className="card">
        <h2>默认配置</h2>
        {defaultRoles.length ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '0.5rem',
            }}
          >
            {defaultRoles.map((r, i) => (
              <button
                key={`${r}-${i}`}
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setShowRole(r)}
                title={ROLE_LABEL[r]}
                style={{ padding: '0.65rem 0.5rem' }}
              >
                <div style={{ fontSize: '1.25rem', lineHeight: 1 }}>{ROLE_ICON[r]}</div>
                <div style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>{ROLE_LABEL[r]}</div>
              </button>
            ))}
          </div>
        ) : (
          <p className="error">该人数暂无默认配置，请改用推荐配置或调整人数。</p>
        )}

        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => navigate(editRoomId ? `/room/${editRoomId}` : '/')}
          >
            返回
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || defaultRoles.length === 0}
            onClick={() => confirm(defaultRoles)}
          >
            {busy ? (editRoomId ? '保存中…' : '创建中…') : editRoomId ? '保存配置' : '确认创建'}
          </button>
        </div>
      </div>

      <div className="card">
        <h2>推荐配置</h2>
        <p className="muted">点一个即可一键使用并创建房间。</p>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className="ghost"
              disabled={busy}
              onClick={() => {
                setMaxPlayers(p.maxPlayers)
                confirm(p.roles)
              }}
            >
              {p.title}
            </button>
          ))}
        </div>
      </div>

      {showRole ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setShowRole(null)}>
          <div className="modal card" onClick={(e) => e.stopPropagation()}>
            <h2>
              {ROLE_ICON[showRole]} {ROLE_LABEL[showRole]}
            </h2>
            <p className="muted">{ROLE_DESC[showRole]}</p>
            <button type="button" className="secondary" onClick={() => setShowRole(null)}>
              关闭
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p className="error">{error}</p> : null}
    </div>
  )
}

