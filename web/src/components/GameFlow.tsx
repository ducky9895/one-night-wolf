import { useEffect, useMemo, useState } from 'react'
import { useRef } from 'react'
import type { NightIntent } from '../game/nightActions'
import { toUserMessage } from '../utils/userFacingError'
import {
  ALL_ROLE_IDS,
  ROLE_LABEL,
  NIGHT_SCHEDULE,
  defaultRolesForPlayerCount,
  emptyDeckCounts,
  expandDeck,
  validateDeck,
  type RoleId,
} from '../game/roles'
import {
  hostDeal,
  hostEndGame,
  hostFinishToReveal,
  hostRestartGame,
  hostNextTalk,
  hostStartVoting,
  hostResolveNightStep,
  hostAdvanceNightStep,
  subscribeAssignment,
  subscribeAssignmentsMap,
  subscribePendingIntent,
  subscribePrivateDoc,
  subscribeVotes,
  submitNightIntent,
  submitVote,
} from '../services/gameService'
import type { PlayerDoc, RoomDoc } from '../types'

function playerLabel(players: Record<string, PlayerDoc>, id: string) {
  const n = players[id]?.name?.trim()
  return n || `玩家 ${id.slice(0, 6)}`
}

type Props = {
  roomId: string
  room: RoomDoc
  players: Record<string, PlayerDoc>
  uid: string
  isHost: boolean
}

export function GameFlow({ roomId, room, players, uid, isHost }: Props) {
  const gamePhase = room.gamePhase ?? 'setup'
  const playerUids = useMemo(
    () =>
      Object.entries(players)
        .sort((a, b) => (a[1].joinedAt?.toMillis?.() ?? 0) - (b[1].joinedAt?.toMillis?.() ?? 0))
        .map(([id]) => id),
    [players],
  )

  const [mine, setMine] = useState<{ initialRole: RoleId; currentRole: RoleId } | null>(null)
  const [allAssign, setAllAssign] = useState<Record<string, { initialRole: RoleId; currentRole: RoleId }> | null>(
    null,
  )
  const [priv, setPriv] = useState<{ nightLines?: string[] } | null>(null)
  const [votes, setVotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    return subscribeAssignment(roomId, uid, (a) => setMine(a))
  }, [roomId, uid])

  useEffect(() => {
    if (gamePhase !== 'reveal' && gamePhase !== 'finished' && room.state !== 'ended') return
    return subscribeAssignmentsMap(roomId, (m) => setAllAssign(m as Record<string, { initialRole: RoleId; currentRole: RoleId }>))
  }, [roomId, gamePhase, room.state])

  useEffect(() => {
    return subscribePrivateDoc(roomId, uid, setPriv)
  }, [roomId, uid])

  useEffect(() => {
    if ((room.gamePhase ?? 'setup') !== 'day') return
    return subscribeVotes(roomId, setVotes)
  }, [roomId, room.gamePhase])

  const others = useMemo(() => playerUids.filter((p) => p !== uid), [playerUids, uid])

  return (
    <div className="game-flow">
      {gamePhase === 'setup' ? (
        <SetupPanel
          roomId={roomId}
          playerUids={playerUids}
          isHost={isHost}
          busy={busy}
          setBusy={setBusy}
          setErr={setErr}
        />
      ) : null}

      {gamePhase === 'night' ? (
        <NightPanel
          roomId={roomId}
          room={room}
          uid={uid}
          isHost={isHost}
          mine={mine}
          otherUids={others}
          players={players}
          busy={busy}
          setBusy={setBusy}
          setErr={setErr}
        />
      ) : null}

      {gamePhase === 'day' ? (
        <DayPanel
          roomId={roomId}
          playerUids={playerUids}
          players={players}
          uid={uid}
          isHost={isHost}
          room={room}
          votes={votes}
          busy={busy}
          setBusy={setBusy}
          setErr={setErr}
        />
      ) : null}

      {gamePhase === 'reveal' || gamePhase === 'finished' || room.state === 'ended' ? (
        <RevealPanel
          roomId={roomId}
          summary={room.winnerSummary ?? ''}
          allAssign={allAssign}
          players={players}
          isHost={isHost}
          busy={busy}
          setBusy={setBusy}
          setErr={setErr}
        />
      ) : null}

      {mine && gamePhase !== 'setup' ? (
        <div className="card">
          <h2>你的身份</h2>
          {mine.initialRole === 'robber' || mine.initialRole === 'insomniac' || mine.initialRole === 'doppelganger' ? (
            <p>
              初始：{ROLE_LABEL[mine.initialRole]}；你确认的当前：{ROLE_LABEL[mine.currentRole]}
            </p>
          ) : (
            <p>初始：{ROLE_LABEL[mine.initialRole]}</p>
          )}
        </div>
      ) : null}

      {priv?.nightLines?.length ? (
        <div className="card">
          <h2>夜晚信息</h2>
          <ul className="player-list">
            {priv.nightLines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {err ? <p className="error">{err}</p> : null}
    </div>
  )
}

function SetupPanel(props: {
  roomId: string
  playerUids: string[]
  isHost: boolean
  busy: boolean
  setBusy: (b: boolean) => void
  setErr: (e: string | null) => void
}) {
  const { roomId, playerUids, isHost, busy, setBusy, setErr } = props
  const n = playerUids.length
  const preset = useMemo(() => {
    try {
      return defaultRolesForPlayerCount(n)
    } catch {
      return [] as RoleId[]
    }
  }, [n])

  const [deckMode, setDeckMode] = useState<'preset' | 'custom'>('preset')
  const [counts, setCounts] = useState<Record<RoleId, number>>(() => emptyDeckCounts())

  useEffect(() => {
    if (!preset.length) return
    const c = emptyDeckCounts()
    for (const r of preset) c[r] = (c[r] ?? 0) + 1
    setCounts(c)
  }, [preset])

  const customList = useMemo(() => expandDeck(counts), [counts])
  const need = n + 3

  function bump(role: RoleId, delta: number) {
    setCounts((c) => {
      const next = { ...c, [role]: Math.max(0, (c[role] ?? 0) + delta) }
      return next
    })
  }

  function fillFromPreset() {
    if (!preset.length) {
      setErr('当前人数无内置预设，请用自定义牌池')
      return
    }
    const c = emptyDeckCounts()
    for (const r of preset) c[r] = (c[r] ?? 0) + 1
    setCounts(c)
    setDeckMode('custom')
    setErr(null)
  }

  async function deal() {
    setErr(null)
    setBusy(true)
    try {
      const roles =
        deckMode === 'preset' ? preset : expandDeck(counts)
      if (deckMode === 'preset' && !preset.length) {
        setErr('当前人数无内置预设，请切换到「自定义牌池」')
        return
      }
      const v = validateDeck(roles, n)
      if (v) {
        setErr(v)
        return
      }
      await hostDeal(roomId, roles, playerUids)
    } catch (e) {
      setErr(toUserMessage(e, '发牌失败'))
    } finally {
      setBusy(false)
    }
  }

  const canDealPreset = deckMode === 'preset' && preset.length > 0
  const canDealCustom = deckMode === 'custom' && customList.length === need

  if (!isHost) {
    return (
      <div className="card">
        <h2>准备阶段</h2>
        <p className="muted">等待房主发牌。</p>
      </div>
    )
  }

  return (
    <div className="card">
      <h2>发牌（房主）</h2>
      <p className="muted">
        {n} 名玩家，共需 {need} 张身份牌（每人 1 张 + 中央 3 张）。
      </p>

      <div className="deck-mode">
        <label>
          <input
            type="radio"
            name="deck"
            checked={deckMode === 'preset'}
            onChange={() => setDeckMode('preset')}
          />{' '}
          内置预设（1 / 4–9 人）
        </label>
        <label>
          <input
            type="radio"
            name="deck"
            checked={deckMode === 'custom'}
            onChange={() => setDeckMode('custom')}
          />{' '}
          自定义牌池
        </label>
      </div>

      {deckMode === 'preset' ? (
        preset.length ? (
          <p className="muted">本局预设：{preset.map((r) => ROLE_LABEL[r]).join('、')}</p>
        ) : (
          <p className="error">当前人数没有内置预设，请改用「自定义牌池」。</p>
        )
      ) : (
        <>
          <p className="muted">
            已选 {customList.length} / {need} 张
            {customList.length !== need ? '（张数需与要求一致才能发牌）' : ''}
          </p>
          <button type="button" className="ghost" onClick={fillFromPreset} disabled={!preset.length}>
            用内置预设填充数量
          </button>
          {ALL_ROLE_IDS.map((role) => (
            <div key={role} className="deck-row">
              <span>{ROLE_LABEL[role]}</span>
              <div className="stepper">
                <button type="button" onClick={() => bump(role, -1)} aria-label="减">
                  −
                </button>
                <span>{counts[role] ?? 0}</span>
                <button type="button" onClick={() => bump(role, 1)} aria-label="加">
                  +
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      <button
        type="button"
        className="primary"
        disabled={busy || (deckMode === 'preset' ? !canDealPreset : !canDealCustom)}
        onClick={deal}
      >
        {busy ? '处理中…' : '洗牌并发牌'}
      </button>
    </div>
  )
}

function NightPanel(props: {
  roomId: string
  room: RoomDoc
  uid: string
  isHost: boolean
  mine: { initialRole: RoleId; currentRole: RoleId } | null
  otherUids: string[]
  players: Record<string, PlayerDoc>
  busy: boolean
  setBusy: (b: boolean) => void
  setErr: (e: string | null) => void
}) {
  const { roomId, room, uid, isHost, mine, otherUids, players, busy, setBusy, setErr } = props
  const idx = room.nightSlotIndex
  const slotRole = idx !== undefined && idx !== null ? NIGHT_SCHEDULE[idx] : null
  const actionUid = room.nightActionUid
  const [leftSec, setLeftSec] = useState<number | null>(null)
  const [localStepDeadlineMs, setLocalStepDeadlineMs] = useState<number | null>(null)
  const appliedForIdx = useRef<number | null>(null)

  // Ding + countdown on each new step.
  useEffect(() => {
    if (idx === null || idx === undefined) return
    setLocalStepDeadlineMs(Date.now() + 15_000)
    appliedForIdx.current = null
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)()
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'sine'
      o.frequency.value = 880
      g.gain.value = 0.08
      o.connect(g)
      g.connect(ctx.destination)
      o.start()
      o.stop(ctx.currentTime + 0.12)
      setTimeout(() => ctx.close().catch(() => {}), 400)
    } catch {
      /* ignore */
    }
  }, [idx])

  useEffect(() => {
    const deadline = localStepDeadlineMs
    if (!deadline) {
      setLeftSec(null)
      return
    }
    const tick = () => {
      const ms = deadline - Date.now()
      setLeftSec(Math.max(0, Math.ceil(ms / 1000)))
    }
    tick()
    const t = window.setInterval(tick, 250)
    return () => window.clearInterval(t)
  }, [localStepDeadlineMs])

  // 倒计时结束后由房主推进（免费方案：不依赖云端定时任务）
  useEffect(() => {
    if (!isHost) return
    if (room.gamePhase !== 'night') return
    if (idx === null || idx === undefined) return
    const deadline = localStepDeadlineMs
    if (!deadline) return

    const ms = Math.max(0, deadline - Date.now())
    const t = window.setTimeout(() => {
      if (busy) return
      if (appliedForIdx.current === idx) return
      appliedForIdx.current = idx
      apply().catch(() => {})
    }, ms + 50)
    return () => window.clearTimeout(t)
  }, [isHost, idx, room.gamePhase, localStepDeadlineMs, busy, roomId, actionUid])

  // 房主：玩家提交后尽快结算本步并写入私密结果（但不推进到下一步）
  useEffect(() => {
    if (!isHost) return
    if (room.gamePhase !== 'night') return
    if (idx === null || idx === undefined) return
    if (!actionUid) return
    if (room.nightStepResolvedAt) return
    // Use realtime pendingIntent to resolve immediately after submit.
    const unsub = subscribePendingIntent(roomId, actionUid, async (intent) => {
      if (!intent) return
      if (intent.nightSlotIndex !== idx) return
      if (busy) return
      try {
        await hostResolveNightStep(roomId)
      } catch {
        /* ignore */
      }
    })
    return () => unsub()
  }, [isHost, room.gamePhase, idx, actionUid, room.nightStepResolvedAt, busy, roomId])

  async function apply() {
    setErr(null)
    setBusy(true)
    try {
      await hostAdvanceNightStep(roomId)
    } catch (e) {
      setErr(toUserMessage(e, '推进失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <h2>夜晚</h2>
      <div className="night-schedule">
        <p className="muted">夜晚步骤（当前步骤将高亮）</p>
        <ol className="player-list">
          {NIGHT_SCHEDULE.map((r, i) => (
            <li key={r} style={i === idx ? { fontWeight: 700 } : undefined}>
              <span className="name">
                {i + 1}. {ROLE_LABEL[r]}
                {i === idx ? '（进行中）' : ''}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {slotRole ? (
        <p className="muted">
          当前步骤：{idx !== null && idx !== undefined ? idx + 1 : 0}/{NIGHT_SCHEDULE.length} · {ROLE_LABEL[slotRole]}
        </p>
      ) : (
        <p className="muted">加载步骤…</p>
      )}
      {leftSec !== null ? <p className="muted">本步剩余时间：{leftSec}s</p> : null}

      <p className="muted">夜晚步骤将自动推进（需要操作时请及时提交）。</p>

      {mine && actionUid === uid ? (
        <IntentForm
          roomId={roomId}
          nightSlotIndex={idx ?? 0}
          slotRole={slotRole}
          mine={mine}
          otherUids={otherUids}
          players={players}
          busy={busy}
          setBusy={setBusy}
          setErr={setErr}
        />
      ) : null}
    </div>
  )
}

function IntentForm(props: {
  roomId: string
  nightSlotIndex: number
  slotRole: RoleId | null
  mine: { initialRole: RoleId; currentRole: RoleId }
  otherUids: string[]
  players: Record<string, PlayerDoc>
  busy: boolean
  setBusy: (b: boolean) => void
  setErr: (e: string | null) => void
}) {
  const { roomId, nightSlotIndex, slotRole, mine, otherUids, players, busy, setBusy, setErr } = props
  const [pick, setPick] = useState(otherUids[0] ?? '')
  const [pick2, setPick2] = useState(otherUids[1] ?? otherUids[0] ?? '')
  const [ci, setCi] = useState<0 | 1 | 2>(0)
  const [c1, setC1] = useState<0 | 1 | 2>(0)
  const [c2, setC2] = useState<0 | 1 | 2>(1)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    setSubmitted(false)
  }, [roomId, nightSlotIndex, slotRole])

  async function send(intent: NightIntent) {
    setErr(null)
    setBusy(true)
    try {
      await submitNightIntent(roomId, nightSlotIndex, intent)
      setSubmitted(true)
    } catch (e) {
      setErr(toUserMessage(e, '提交失败'))
    } finally {
      setBusy(false)
    }
  }

  if (!slotRole) return null

  if (submitted) {
    return <p className="muted">已提交操作，等待本步结束…</p>
  }

  if (slotRole === 'doppelganger') {
    return (
      <div className="field">
        <span>复制一名玩家</span>
        <select value={pick} onChange={(e) => setPick(e.target.value)}>
          {otherUids.map((id) => (
            <option key={id} value={id}>
              {playerLabel(players, id)}
            </option>
          ))}
        </select>
        <button type="button" className="secondary" disabled={busy || !pick} onClick={() => send({ kind: 'doppelganger', targetUid: pick })}>
          确认
        </button>
      </div>
    )
  }

  if (slotRole === 'werewolf' && mine.currentRole === 'werewolf') {
    return (
      <div className="field">
        <span>独狼：查看中央第几张</span>
        <select value={ci} onChange={(e) => setCi(Number(e.target.value) as 0 | 1 | 2)}>
          <option value={0}>1</option>
          <option value={1}>2</option>
          <option value={2}>3</option>
        </select>
        <button type="button" className="secondary" disabled={busy} onClick={() => send({ kind: 'werewolf_center', index: ci })}>
          提交
        </button>
      </div>
    )
  }

  if (slotRole === 'seer') {
    return (
      <div className="field">
        <p className="muted">二选一</p>
        <div className="row spread">
          <span>看一名玩家</span>
          <select value={pick} onChange={(e) => setPick(e.target.value)}>
            {otherUids.map((id) => (
              <option key={id} value={id}>
                {playerLabel(players, id)}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="secondary" disabled={busy || !pick || otherUids.length === 0} onClick={() => send({ kind: 'seer_player', targetUid: pick })}>
          查看玩家
        </button>
        <div className="row">
          <select value={c1} onChange={(e) => setC1(Number(e.target.value) as 0 | 1 | 2)}>
            <option value={0}>中央1</option>
            <option value={1}>中央2</option>
            <option value={2}>中央3</option>
          </select>
          <select value={c2} onChange={(e) => setC2(Number(e.target.value) as 0 | 1 | 2)}>
            <option value={0}>中央1</option>
            <option value={1}>中央2</option>
            <option value={2}>中央3</option>
          </select>
        </div>
        <button type="button" className="secondary" disabled={busy || c1 === c2} onClick={() => send({ kind: 'seer_center', a: c1, b: c2 })}>
          查看两张中央
        </button>
      </div>
    )
  }

  if (slotRole === 'robber') {
    return (
      <div className="field">
        <span>与一名玩家交换，或选择不交换</span>
        <select value={pick} onChange={(e) => setPick(e.target.value)}>
          {otherUids.map((id) => (
            <option key={id} value={id}>
              {playerLabel(players, id)}
            </option>
          ))}
        </select>
        <div className="row">
          <button type="button" className="secondary" disabled={busy} onClick={() => send({ kind: 'robber', targetUid: null })}>
            不交换
          </button>
          <button type="button" className="secondary" disabled={busy || !pick} onClick={() => send({ kind: 'robber', targetUid: pick })}>
            交换
          </button>
        </div>
      </div>
    )
  }

  if (slotRole === 'troublemaker') {
    const bChoices = otherUids.filter((x) => x !== pick)
    return (
      <div className="field">
        <span>交换两名其他玩家</span>
        <select value={pick} onChange={(e) => setPick(e.target.value)}>
          {otherUids.map((id) => (
            <option key={id} value={id}>
              A {playerLabel(players, id)}
            </option>
          ))}
        </select>
        <select value={pick2} onChange={(e) => setPick2(e.target.value)}>
          {bChoices.map((id) => (
            <option key={id} value={id}>
              B {playerLabel(players, id)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="secondary"
          disabled={busy || pick === pick2 || otherUids.length < 2}
          onClick={() => send({ kind: 'troublemaker', a: pick, b: pick2 })}
        >
          确认
        </button>
      </div>
    )
  }

  if (slotRole === 'drunk') {
    return (
      <div className="field">
        <span>与中央一张交换（不可看）</span>
        <select value={ci} onChange={(e) => setCi(Number(e.target.value) as 0 | 1 | 2)}>
          <option value={0}>1</option>
          <option value={1}>2</option>
          <option value={2}>3</option>
        </select>
        <button type="button" className="secondary" disabled={busy} onClick={() => send({ kind: 'drunk', centerIndex: ci })}>
          提交
        </button>
      </div>
    )
  }

  return <p className="muted">本步无需你操作，或等待房主点击下一步。</p>
}

function DayPanel(props: {
  roomId: string
  playerUids: string[]
  players: Record<string, PlayerDoc>
  uid: string
  isHost: boolean
  room: RoomDoc
  votes: Record<string, string>
  busy: boolean
  setBusy: (b: boolean) => void
  setErr: (e: string | null) => void
}) {
  const { roomId, playerUids, players, uid, isHost, room, votes, busy, setBusy, setErr } = props
  const [target, setTarget] = useState(playerUids[0] ?? '')

  async function vote() {
    setErr(null)
    setBusy(true)
    try {
      await submitVote(roomId, target)
    } catch (e) {
      setErr(toUserMessage(e, '投票失败'))
    } finally {
      setBusy(false)
    }
  }

  async function finish() {
    setErr(null)
    setBusy(true)
    try {
      await hostFinishToReveal(roomId)
    } catch (e) {
      setErr(toUserMessage(e, '结算失败'))
    } finally {
      setBusy(false)
    }
  }

  if (room.dayStage !== 'voting') {
    return (
      <div className="card">
        <h2>白天 · 讨论</h2>
        <p className="muted">
          第 {room.talkRound ?? 1} 轮 · 当前发言：{room.talkSpeakerUid ? playerLabel(players, room.talkSpeakerUid) : '…'} ·
          方向：{room.talkDirection === 'cw' ? '顺时针' : room.talkDirection === 'ccw' ? '逆时针' : '…'}
        </p>
        {isHost ? (
          <div className="row">
            <button type="button" className="secondary" disabled={busy} onClick={async () => {
              setErr(null); setBusy(true)
              try { await hostNextTalk(roomId, playerUids) } catch (e) { setErr(toUserMessage(e, '无法推进发言')) }
              finally { setBusy(false) }
            }}>
              下一位发言
            </button>
            <button type="button" className="primary" disabled={busy} onClick={async () => {
              setErr(null); setBusy(true)
              try { await hostStartVoting(roomId) } catch (e) { setErr(toUserMessage(e, '无法开始投票')) }
              finally { setBusy(false) }
            }}>
              开始投票
            </button>
          </div>
        ) : (
          <p className="muted">等待房主推进发言/开始投票。</p>
        )}
      </div>
    )
  }

  const tally = useMemo(() => {
    const t: Record<string, number> = {}
    for (const v of Object.values(votes)) t[v] = (t[v] ?? 0) + 1
    return t
  }, [votes])

  return (
    <div className="card">
      <h2>白天 · 投票</h2>
      <p className="muted">投票后会显示当前票型（实时）。</p>
      <label className="field">
        <span>投给谁</span>
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          {playerUids.map((id) => (
            <option key={id} value={id}>
              {playerLabel(players, id)}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="primary" disabled={busy} onClick={vote}>
        {busy ? '提交中…' : '提交投票'}
      </button>
      <p className="muted">你的投票：{votes[uid] ? playerLabel(players, votes[uid]!) : '未投'}</p>

      <div className="card" style={{ padding: '0.75rem' }}>
        <h2>当前票型</h2>
        <ul className="player-list">
          {playerUids.map((id) => (
            <li key={id}>
              <span className="name">{playerLabel(players, id)}</span>
              <span className="badge">{tally[id] ?? 0}</span>
            </li>
          ))}
        </ul>
      </div>

      {isHost ? (
        <button type="button" className="secondary" disabled={busy} onClick={finish}>
          结束投票并结算
        </button>
      ) : null}
    </div>
  )
}

function RevealPanel(props: {
  roomId: string
  summary: string
  allAssign: Record<string, { initialRole: RoleId; currentRole: RoleId }> | null
  players: Record<string, PlayerDoc>
  isHost: boolean
  busy: boolean
  setBusy: (b: boolean) => void
  setErr: (e: string | null) => void
}) {
  const { roomId, summary, allAssign, players, isHost, busy, setBusy, setErr } = props

  async function end() {
    setErr(null)
    setBusy(true)
    try {
      await hostEndGame(roomId)
    } catch (e) {
      setErr(toUserMessage(e, '结束失败'))
    } finally {
      setBusy(false)
    }
  }

  async function restart() {
    setErr(null)
    setBusy(true)
    try {
      await hostRestartGame(roomId)
    } catch (e) {
      setErr(toUserMessage(e, '新一局失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <h2>结算</h2>
      <p>{summary}</p>
      {allAssign ? (
        <ul className="player-list">
          {Object.entries(allAssign).map(([id, a]) => (
            <li key={id}>
              <span className="name">
                {players[id]?.name ?? id}: {ROLE_LABEL[a.currentRole]}（初始 {ROLE_LABEL[a.initialRole]}）
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">加载公开身份…</p>
      )}
      {isHost ? (
        <div className="row">
          <button type="button" className="primary" disabled={busy} onClick={restart}>
            再来一局
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={end}>
            结束游戏
          </button>
        </div>
      ) : null}
    </div>
  )
}
