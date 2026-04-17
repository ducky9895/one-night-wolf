import type { Timestamp } from 'firebase/firestore'

export type RoomState = 'lobby' | 'playing' | 'ended'

export type GamePhase = 'setup' | 'night' | 'day' | 'reveal' | 'finished'
export type DayStage = 'discussion' | 'voting'
export type TalkDirection = 'cw' | 'ccw'

export type RoomDoc = {
  hostUid: string
  state: RoomState
  createdAt: Timestamp
  updatedAt: Timestamp
  gamePhase?: GamePhase

  /** 房间设置：计划人数（用于座位/机器人模拟等） */
  maxPlayers?: number | null
  /** 房间设置：本局牌组（长度应为 maxPlayers + 3） */
  deckRoles?: string[] | null

  /** 当前需要提交夜晚操作的玩家（仅当本步需要操作时为 uid） */
  nightActionUid?: string | null
  /** Index into NIGHT_SCHEDULE */
  nightSlotIndex?: number | null
  /** 夜晚当前步骤开始时间（用于计时） */
  nightStepStartedAt?: Timestamp | null
  /** 本步是否已结算（用于提交后即时写入结果，但仍等待满时长才推进） */
  nightStepResolvedAt?: Timestamp | null
  /** 白天阶段：讨论/投票 */
  dayStage?: DayStage
  /** 第几轮讨论（1..3） */
  talkRound?: number | null
  /** 当前发言者 uid */
  talkSpeakerUid?: string | null
  /** 顺/逆时针 */
  talkDirection?: TalkDirection | null
  winnerSummary?: string | null
}

export type PlayerDoc = {
  name: string
  joinedAt: Timestamp
  /** 座位号 1..maxPlayers；null/undefined 表示起立未入座 */
  seat?: number | null
  /** 是否为模拟机器人 */
  isBot?: boolean
}

export type AssignmentDoc = {
  initialRole: string
  currentRole: string
}
