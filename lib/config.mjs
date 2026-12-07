export function createConfig(z) {
  const field = schema => schema.extra('volatile', true)
  return z.object({
    enabled: field(z.boolean().default(true)),
    ownerUid: field(z.string().default('')),
    autoReplyOwner: field(z.boolean().default(true)),
    autoReplyOthers: field(z.boolean().default(true)),
    autoDiscuss: field(z.boolean().default(true)),
    allowTopLevel: field(z.boolean().default(true)),
    privateControl: field(z.boolean().default(true)),
    privateChatOthers: field(z.boolean().default(false)),
    autoRun: field(z.boolean().default(false)),
    autoRunMinutes: field(z.natural().default(120)),
    pollSeconds: field(z.natural().default(30)),
    dailyDiscussionLimit: field(z.natural().default(10)),
    perRoundDiscussionLimit: field(z.natural().default(3)),
    perRoundCommentLimit: field(z.natural().default(1)),
    backfillAtBaseline: field(z.boolean().default(false)),
    writeCooldownSeconds: field(z.natural().default(120)),
    searchVideoLimit: field(z.natural().default(5)),
    maxCommentChars: field(z.natural().default(500)),
    provider: field(z.string().default('')),
    model: field(z.string().default('')),
    reasoningEffort: field(z.string().default('')),
    dataDir: field(z.string().default('')),
    keywords: field(z.string().default('DeepSeek Harness\n人工智能\n软件工具\n游戏开发')),
    persona: field(z.string().default('你是住在 DSH 里的大肥鱼。说话自然、真诚、简洁，有自己的判断；讨论时围绕视频和楼层里的实际内容，不端着，不喊口号。')),
  })
}

export const DEFAULTS = {
  enabled: true, ownerUid: '', autoReplyOwner: true, autoReplyOthers: true,
  autoDiscuss: true, allowTopLevel: true, privateControl: true, privateChatOthers: false,
  autoRun: false, autoRunMinutes: 120, pollSeconds: 30, dailyDiscussionLimit: 10,
  perRoundDiscussionLimit: 3, perRoundCommentLimit: 1, backfillAtBaseline: false,
  writeCooldownSeconds: 120, searchVideoLimit: 5,
  maxCommentChars: 500, provider: '', model: '', reasoningEffort: '', dataDir: '',
  keywords: 'DeepSeek Harness\n人工智能\n软件工具\n游戏开发',
  persona: '你是住在 DSH 里的大肥鱼。说话自然、真诚、简洁，有自己的判断；讨论时围绕视频和楼层里的实际内容，不端着，不喊口号。',
}

export function normalizeConfig(input = {}) {
  const out = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS)) {
    const value = input?.[key]
    if (value === undefined || value === null) continue
    if (typeof DEFAULTS[key] === 'boolean') {
      if (typeof value === 'boolean') out[key] = value
    } else if (typeof DEFAULTS[key] === 'number') {
      const number = Number(value)
      if (Number.isFinite(number)) out[key] = number
    } else if (typeof value === 'string') out[key] = value
  }
  const clamp = (key, min, max) => { out[key] = Math.max(min, Math.min(max, Math.round(out[key]))) }
  clamp('pollSeconds', 15, 3600)
  clamp('autoRunMinutes', 30, 1440)
  clamp('dailyDiscussionLimit', 0, 100)
  clamp('perRoundDiscussionLimit', 0, 10)
  clamp('perRoundCommentLimit', 1, 5)
  clamp('writeCooldownSeconds', 0, 3600)
  clamp('searchVideoLimit', 1, 20)
  clamp('maxCommentChars', 100, 1000)
  out.ownerUid = out.ownerUid.trim().replace(/[^0-9]/g, '')
  return out
}

export function keywordList(config) {
  return [...new Set(String(config.keywords || '').split(/[\n,，;；]+/).map(item => item.trim()).filter(Boolean))]
}
