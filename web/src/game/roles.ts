/** Role card ids (stable English keys). */
export type RoleId =
  | 'doppelganger'
  | 'werewolf'
  | 'minion'
  | 'mason'
  | 'seer'
  | 'robber'
  | 'troublemaker'
  | 'drunk'
  | 'insomniac'
  | 'villager'
  | 'hunter'
  | 'tanner'

/** 自定义牌池界面里可配置的全部身份类型（与实体 16 张池一致，可多张同身份）。 */
export const ALL_ROLE_IDS: RoleId[] = [
  'doppelganger',
  'werewolf',
  'minion',
  'mason',
  'seer',
  'robber',
  'troublemaker',
  'drunk',
  'insomniac',
  'villager',
  'hunter',
  'tanner',
]

export const ROLE_LABEL: Record<RoleId, string> = {
  doppelganger: '化身幽灵',
  werewolf: '狼人',
  minion: '爪牙',
  mason: '守夜人',
  seer: '预言家',
  robber: '强盗',
  troublemaker: '捣蛋鬼',
  drunk: '酒鬼',
  insomniac: '失眠者',
  villager: '村民',
  hunter: '猎人',
  tanner: '皮匠',
}

export const ROLE_ICON: Record<RoleId, string> = {
  doppelganger: '🪞',
  werewolf: '🐺',
  minion: '🧟',
  mason: '🧱',
  seer: '🔮',
  robber: '🧤',
  troublemaker: '🃏',
  drunk: '🍺',
  insomniac: '🌙',
  villager: '🧑',
  hunter: '🏹',
  tanner: '🧵',
}

export const ROLE_DESC: Record<RoleId, string> = {
  doppelganger: '夜晚最先行动。选择一名玩家复制其身份（并视作你变成该身份，后续可能继续行动）。',
  werewolf: '若有多名狼人：互相确认同伴。若你是独狼：可查看一张中央牌。',
  minion: '夜晚得知所有狼人是谁（狼人不知道你是谁）。',
  mason: '若有两名守夜人：互相确认同伴；若只有一名：得知自己是唯一守夜人。',
  seer: '二选一：查看一名玩家的身份，或查看两张中央牌。',
  robber: '可选择与一名玩家交换身份牌，并查看你交换后得到的新身份；也可以选择不交换。',
  troublemaker: '选择两名其他玩家交换他们的身份牌（你不会看到他们的新身份）。',
  drunk: '必须与一张中央牌交换（不可查看）。',
  insomniac: '夜晚最后行动，查看自己此刻的身份。',
  villager: '夜晚不行动。',
  hunter: '夜晚不行动；白天投票结算时若你死亡，你投的那个人也会死亡。',
  tanner: '你的目标是让自己被投死。',
}

/** Night wake order (table order). */
export const NIGHT_SCHEDULE: RoleId[] = [
  'doppelganger',
  'werewolf',
  'minion',
  'mason',
  'seer',
  'robber',
  'troublemaker',
  'drunk',
  'insomniac',
]

export function isWerewolfTeam(role: RoleId): boolean {
  return role === 'werewolf' || role === 'minion'
}

export function isVillageTeam(role: RoleId): boolean {
  return !isWerewolfTeam(role) && role !== 'tanner'
}

/** Preset: player count -> roles in play (length = n + 3). */
export function defaultRolesForPlayerCount(n: number): RoleId[] {
  const presets: Record<number, RoleId[]> = {
    // 开发者/开放测试：单人也能跑完整流程（避免需要选择其他玩家的角色）
    1: ['werewolf', 'seer', 'drunk', 'insomniac'],
    4: ['werewolf', 'werewolf', 'seer', 'robber', 'troublemaker', 'drunk', 'villager'],
    5: [
      'werewolf',
      'werewolf',
      'seer',
      'robber',
      'troublemaker',
      'drunk',
      'insomniac',
      'villager',
    ],
    6: [
      'doppelganger',
      'werewolf',
      'werewolf',
      'seer',
      'robber',
      'troublemaker',
      'drunk',
      'insomniac',
      'villager',
    ],
    7: [
      'doppelganger',
      'werewolf',
      'werewolf',
      'seer',
      'robber',
      'troublemaker',
      'drunk',
      'insomniac',
      'villager',
      'tanner',
    ],
    8: [
      'doppelganger',
      'werewolf',
      'werewolf',
      'minion',
      'seer',
      'robber',
      'troublemaker',
      'drunk',
      'insomniac',
      'villager',
      'hunter',
    ],
    9: [
      'doppelganger',
      'werewolf',
      'werewolf',
      'minion',
      'seer',
      'robber',
      'troublemaker',
      'drunk',
      'insomniac',
      'villager',
      'hunter',
      'tanner',
    ],
  }
  const r = presets[n]
  if (!r || r.length !== n + 3) {
    throw new Error(`No default deck for ${n} players (need ${n + 3} roles)`)
  }
  return r
}

/** 将各身份数量展开为发牌用的一维列表。 */
export function expandDeck(counts: Record<RoleId, number>): RoleId[] {
  const out: RoleId[] = []
  for (const r of ALL_ROLE_IDS) {
    const c = Math.max(0, Math.floor(counts[r] ?? 0))
    for (let i = 0; i < c; i++) out.push(r)
  }
  return out
}

export function emptyDeckCounts(): Record<RoleId, number> {
  return Object.fromEntries(ALL_ROLE_IDS.map((r) => [r, 0])) as Record<RoleId, number>
}

/** 返回错误文案，或 null 表示可发牌。 */
export function validateDeck(roles: RoleId[], playerCount: number): string | null {
  const need = playerCount + 3
  if (roles.length !== need) {
    return `需要恰好 ${need} 张身份牌（当前 ${roles.length} 张）`
  }
  const mason = roles.filter((r) => r === 'mason').length
  if (mason === 1) {
    return '守夜人建议 0 张或 2 张（不要只放 1 张）'
  }
  return null
}
