import { normalizeComment } from './bilibili.mjs'

function cursorQuery(kind, cursor = {}) {
  if (!cursor?.id) return {}
  return kind === 'at' ? { id: cursor.id, at_time: cursor.time || 0 } : { id: cursor.id, reply_time: cursor.time || 0 }
}

// B站 msgfeed 的真实形状是 { id, user, at_time, item: { source_id, root_id, subject_id, uri, source_content } }，
// 评论坐标全在嵌套的 item 里；早期实现按扁平结构读取，导致每条通知都因缺少 source_id 被过滤掉。
export function normalizeNotification(item, kind) {
  const payload = item?.item && typeof item.item === 'object' ? item.item : item
  const pick = (key) => payload?.[`${key}_str`] ?? payload?.[key] ?? item?.[`${key}_str`] ?? item?.[key]
  const rpid = String(pick('source_id') ?? pick('rpid') ?? '')
  const root = String(pick('root_id') ?? pick('root') ?? rpid)
  const aid = String(pick('subject_id') ?? pick('oid') ?? '')
  const timestamp = Number(kind === 'at' ? item?.at_time : item?.reply_time) || 0
  const uri = String(payload?.uri || item?.uri || '')
  return {
    id: `${kind}:${String(item?.id_str ?? item?.id ?? `${rpid}:${timestamp}`)}`,
    kind,
    mid: String(item?.user?.mid ?? item?.user?.mid_str ?? ''),
    name: item?.user?.nickname || item?.user?.uname || '',
    message: String(payload?.source_content || payload?.content || '').trim(),
    targetContent: String(payload?.target_reply_content || payload?.root_reply_content || ''),
    aid,
    bvid: uri.match(/BV1[0-9A-Za-z]{9}/i)?.[0] || '',
    rpid,
    root: root === '0' ? rpid : root,
    parent: rpid,
    businessId: Number(payload?.business_id ?? item?.business_id) || 1,
    timestamp,
    uri,
  }
}

export async function notificationPage(client, kind, cursor = {}) {
  if (!['at', 'reply'].includes(kind)) throw new Error(`未知通知类型 ${kind}`)
  const data = await client.request(`https://api.bilibili.com/x/msgfeed/${kind}`, {
    requireAuth: true,
    query: { platform: 'web', build: 0, mobi_app: 'web', ...cursorQuery(kind, cursor) },
  })
  const raw = Array.isArray(data.items) ? data.items : []
  const items = raw.map(item => normalizeNotification(item, kind)).filter(item => item.rpid && item.mid)
  return {
    items,
    // rawCount 用来分辨「B站本来就没有 @」和「有 @ 但一条都没解析出来」：后者是接口结构漂移的信号。
    rawCount: raw.length,
    cursor: { id: String(data.cursor?.id ?? ''), time: Number(data.cursor?.time) || 0, isEnd: Boolean(data.cursor?.is_end) },
  }
}

export async function interactionUnread(client) {
  const data = await client.request('https://api.vc.bilibili.com/x/im/web/msgfeed/unread', {
    requireAuth: true, query: { build: 0, mobi_app: 'web' },
  })
  return { at: Number(data.at) || 0, reply: Number(data.reply) || 0, combined: Number(data.recv_reply) || 0 }
}

export async function privateUnread(client) {
  const data = await client.request('https://api.vc.bilibili.com/session_svr/v1/session_svr/single_unread', {
    requireAuth: true,
    query: { unread_type: 0, show_unfollow_list: 1, show_dustbin: 1, build: 0, mobi_app: 'web' },
  })
  return Object.values(data || {}).reduce((sum, value) => sum + (Number(value) || 0), 0)
}

export async function privateSessions(client) {
  const data = await client.request('https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions', {
    requireAuth: true,
    query: { session_type: 1, group_fold: 1, unfollow_fold: 0, sort_rule: 2, size: 50, build: 0, mobi_app: 'web' },
  })
  return (data.session_list || []).map(session => ({
    talkerId: String(session.talker_id ?? session.talker_id_str ?? ''),
    unread: Number(session.unread_count) || 0,
    maxSeqno: String(session.max_seqno ?? '0'),
    ackSeqno: String(session.ack_seqno ?? '0'),
    timestamp: Number(session.session_ts) || 0,
  })).filter(session => session.talkerId)
}

function normalizePrivateMessage(message, talkerId) {
  let content = message.content
  try { content = JSON.parse(message.content) } catch {}
  const text = message.msg_type === 1 ? String(content?.content ?? '') : `[非文字消息 msg_type=${message.msg_type}]`
  return {
    id: `dm:${talkerId}:${String(message.msg_key_str ?? message.msg_key ?? message.msg_seqno)}`,
    kind: 'dm', talkerId,
    mid: String(message.sender_uid ?? ''),
    receiverId: String(message.receiver_id ?? ''),
    message: text,
    msgKey: String(message.msg_key_str ?? message.msg_key ?? ''),
    seqno: String(message.msg_seqno ?? '0'),
    timestamp: Number(message.timestamp) || 0,
    withdrawn: Boolean(message.msg_status),
  }
}

export async function privateMessages(client, talkerId, { sessionType = 1, size = 20 } = {}) {
  const data = await client.request('https://api.vc.bilibili.com/svr_sync/v1/svr_sync/fetch_session_msgs', {
    requireAuth: true,
    query: { talker_id: talkerId, session_type: sessionType, size, build: 0, mobi_app: 'web' },
  })
  return (data.messages || [])
    .map(message => normalizePrivateMessage(message, talkerId))
    .sort((a, b) => Number(a.seqno) - Number(b.seqno))
}

export async function sendPrivateMessage(client, { targetUid, selfUid, deviceId, text }) {
  const content = String(text || '').trim()
  if (!content) throw new Error('私信正文为空')
  if (Buffer.byteLength(content, 'utf8') > 2000) throw new Error('私信超过 2000 字节')
  const credential = await client.getCredentials()
  if (!credential?.biliJct) throw new Error('登录凭据缺少 bili_jct')
  const query = await client.sign({ w_sender_uid: selfUid, w_receiver_id: targetUid, w_dev_id: deviceId })
  const data = await client.request(`https://api.vc.bilibili.com/web_im/v1/web_im/send_msg?${query}`, {
    method: 'POST', requireAuth: true,
    form: {
      'msg[sender_uid]': selfUid, 'msg[receiver_id]': targetUid, 'msg[receiver_type]': 1,
      'msg[msg_type]': 1, 'msg[msg_status]': 0, 'msg[dev_id]': deviceId,
      'msg[timestamp]': Math.floor(Date.now() / 1000), 'msg[new_face_version]': 0,
      'msg[content]': JSON.stringify({ content }),
      from_firework: 0, build: 0, mobi_app: 'web',
      csrf: credential.biliJct, csrf_token: credential.biliJct,
    },
  })
  const msgKey = String(data?.msg_key_str ?? data?.msg_key ?? '')
  if (!msgKey) {
    const error = new Error('私信接口没有返回 msg_key，发送状态待核实')
    error.code = 'UNCONFIRMED'
    throw error
  }
  return { msgKey, raw: data }
}

export async function commentsLatest(client, aid, { count = 20, offset = '' } = {}) {
  const query = await client.sign({
    type: 1, oid: aid, mode: 2, ps: Math.min(20, count), plat: 1,
    web_location: 1315875, pagination_str: JSON.stringify({ offset }),
  })
  const data = await client.request(`https://api.bilibili.com/x/v2/reply/wbi/main?${query}`)
  const seen = new Set()
  const comments = []
  for (const raw of [...(data.top_replies || []), ...(data.replies || [])]) {
    const comment = normalizeComment(raw)
    if (!comment?.rpid || seen.has(comment.rpid)) continue
    seen.add(comment.rpid)
    comments.push(comment)
  }
  return {
    comments,
    nextOffset: data.cursor?.pagination_reply?.next_offset || '',
    isEnd: Boolean(data.cursor?.is_end),
    total: Number(data.cursor?.all_count) || comments.length,
  }
}

export async function subtitlesWbi(client, video) {
  const query = await client.sign({ bvid: video.bvid, cid: video.cid })
  const data = await client.request(`https://api.bilibili.com/x/player/wbi/v2?${query}`)
  const tracks = data?.subtitle?.subtitles || []
  if (!tracks.length) return { available: false, text: '' }
  const track = tracks.find(item => /zh|中文/.test(`${item.lan}${item.lan_doc}`)) || tracks[0]
  const subtitleUrl = track.subtitle_url?.startsWith('//') ? `https:${track.subtitle_url}` : track.subtitle_url
  const { json } = await client.rawRequest(new URL(subtitleUrl))
  return {
    available: true,
    language: track.lan_doc || track.lan,
    text: (json.body || []).map(item => item.content).join('\n'),
  }
}
