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

