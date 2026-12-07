import crypto from 'node:crypto'
import dns from 'node:dns'

try { dns.setDefaultResultOrder('ipv4first') } catch {}

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MIXIN_ORDER = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52]

export class BiliError extends Error {
  constructor(message, code = 'BILI_ERROR', details = {}) {
    super(message)
    this.name = 'BiliError'
    this.code = code
    this.details = details
  }
}

export function stripHtml(text) {
  return String(text || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()
}

export function parseBiliJson(text) {
  const guarded = String(text).replace(/("(?:id|msg_key|subject_id|source_id|root_id|parent_id|rpid|root|parent|msg_seqno)"\s*:\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"')
  return JSON.parse(guarded)
}

export function parseVideoId(input) {
  const value = String(input || '').trim()
  const bv = value.match(/BV1[0-9A-Za-z]{9}/i)?.[0]
  if (bv) return { bvid: bv }
  const av = value.match(/(?:^|\bav)(\d+)/i)?.[1] || (/^\d+$/.test(value) ? value : undefined)
  if (av) return { aid: av }
  if (/^(?:https?:\/\/)?b23\.tv\//i.test(value)) return { shortUrl: /^https?:/i.test(value) ? value : `https://${value}` }
  throw new BiliError('没有识别到 BV、av 或 b23.tv 视频地址', 'INVALID_VIDEO_ID')
}

export function normalizeComment(comment) {
  if (!comment) return null
  return {
    rpid: String(comment.rpid_str ?? comment.rpid ?? ''),
    oid: String(comment.oid ?? ''),
    root: String(comment.root_str ?? comment.root ?? '0'),
    parent: String(comment.parent_str ?? comment.parent ?? '0'),
    mid: String(comment.mid ?? comment.member?.mid ?? ''),
    name: comment.member?.uname || comment.uname || '',
    message: comment.content?.message || comment.message || '',
    ctime: comment.ctime || 0,
    like: comment.like || 0,
    replies: comment.rcount || 0,
    mentionMids: (comment.content?.members || []).map(member => String(member.mid_str ?? member.mid ?? '')).filter(Boolean),
    state: comment.state ?? 0,
    invisible: Boolean(comment.invisible),
  }
}

export function getSetCookie(headers) {
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie()
  const combined = headers.get('set-cookie')
  return combined ? [combined] : []
}

export function parseCredential(values) {
  const result = {}
  const aliases = {
    sessdata: 'sessdata', bili_jct: 'biliJct', dedeuserid: 'dedeUserId',
    dedeuserid__ckmd5: 'dedeUserIdCkMd5', buvid3: 'buvid3', buvid4: 'buvid4',
    sid: 'sid', ac_time_value: 'acTimeValue',
  }
  for (const [key, value] of Object.entries(values)) {
    const target = aliases[key.toLowerCase()]
    if (target && value) result[target] = value
  }
  return result
}

export class BiliClient {
  constructor({ getCredentials, fetchImpl = globalThis.fetch } = {}) {
    this.getCredentials = getCredentials || (async () => undefined)
    this.fetch = fetchImpl
    this.wbi = null
  }

  async cookieHeader() {
    const credential = await this.getCredentials()
    if (!credential) return ''
    const pairs = [
      ['SESSDATA', credential.sessdata], ['bili_jct', credential.biliJct],
      ['buvid3', credential.buvid3], ['DedeUserID', credential.dedeUserId],
    ].filter(([, value]) => value)
    return pairs.map(([key, value]) => `${key}=${value}`).join('; ')
  }

  async fetchResponse(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase()
    const attempts = method === 'GET' ? 3 : 1
    let lastError
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const signal = options.signal || AbortSignal.timeout(15000)
        return await this.fetch(url, { ...options, signal })
      } catch (error) {
        lastError = error
        if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)))
      }
    }
    const cause = lastError?.cause?.code || lastError?.code || lastError?.message || 'fetch failed'
    throw new BiliError(`B站网络请求失败：${cause}`, 'NETWORK_ERROR', { causeCode: String(cause) })
  }

  async rawRequest(url, { method = 'GET', query, form, requireAuth = false, signal } = {}) {
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
      }
    }
    const cookie = await this.cookieHeader()
    if (requireAuth && !cookie.includes('SESSDATA=')) {
      throw new BiliError('尚未登录 B站，请先在设置页扫码登录', 'AUTH_REQUIRED')
    }
    const headers = {
      'User-Agent': USER_AGENT,
      Accept: 'application/json, text/plain, */*',
      Referer: 'https://www.bilibili.com',
      Origin: 'https://www.bilibili.com',
      ...(cookie ? { Cookie: cookie } : {}),
    }
    let body
    if (form) {
      body = new URLSearchParams()
      for (const [key, value] of Object.entries(form)) {
        if (value !== undefined && value !== null) body.set(key, String(value))
      }
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
    }
    const response = await this.fetchResponse(url, { method, headers, body, signal })
    const text = await response.text()
    let json
    try { json = parseBiliJson(text) } catch {
      throw new BiliError(`B站返回了非 JSON 响应（HTTP ${response.status}）`, 'BAD_RESPONSE', { status: response.status })
    }
    if (!response.ok) throw new BiliError(`B站请求失败（HTTP ${response.status}）`, `HTTP_${response.status}`, { status: response.status })
    return { json, response }
  }

  async requestText(url) {
    const cookie = await this.cookieHeader()
    const response = await this.fetchResponse(url, {
      headers: {
        'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml',
        Referer: 'https://www.bilibili.com', ...(cookie ? { Cookie: cookie } : {}),
      },
    })
    const text = await response.text()
    if (!response.ok) throw new BiliError(`B站页面请求失败（HTTP ${response.status}）`, `HTTP_${response.status}`)
    return text
  }

  async request(url, options = {}) {
    const { json } = await this.rawRequest(typeof url === 'string' ? new URL(url) : url, options)
    if (json.code !== 0) {
      throw new BiliError(json.message || json.msg || `B站错误码 ${json.code}`, `BILI_${json.code}`, { apiCode: json.code })
    }
    return json.data
  }

  async mixinKey() {
    if (this.wbi && Date.now() - this.wbi.at < 6 * 60 * 60 * 1000) return this.wbi.key
    const { json } = await this.rawRequest(new URL('https://api.bilibili.com/x/web-interface/nav'))
    const nav = json.data || {}
    if (!nav?.wbi_img && json.code !== 0 && json.code !== -101) {
      throw new BiliError(json.message || json.msg || `B站错误码 ${json.code}`, `BILI_${json.code}`, { apiCode: json.code })
    }
    const img = nav?.wbi_img?.img_url?.split('/').pop()?.split('.')[0]
    const sub = nav?.wbi_img?.sub_url?.split('/').pop()?.split('.')[0]
    if (!img || !sub) throw new BiliError('没有取得 B站 WBI 签名材料', 'WBI_UNAVAILABLE')
    const raw = `${img}${sub}`
    const key = MIXIN_ORDER.map(index => raw[index]).join('').slice(0, 32)
    this.wbi = { key, at: Date.now() }
    return key
  }

  async sign(params) {
    const key = await this.mixinKey()
    const input = { ...params, wts: Math.floor(Date.now() / 1000) }
    const query = Object.keys(input).sort().map(name => {
      const value = String(input[name]).replace(/[!'()*]/g, '')
      return `${encodeURIComponent(name)}=${encodeURIComponent(value)}`
    }).join('&')
    return `${query}&w_rid=${crypto.createHash('md5').update(query + key).digest('hex')}`
  }

  async createQrLogin() {
    const data = await this.request('https://passport.bilibili.com/x/passport-login/web/qrcode/generate')
    return { qrcodeKey: data.qrcode_key, url: data.url }
  }

  async pollQrLogin(qrcodeKey) {
    const url = new URL('https://passport.bilibili.com/x/passport-login/web/qrcode/poll')
    url.searchParams.set('qrcode_key', qrcodeKey)
    const { json, response } = await this.rawRequest(url)
    const data = json.data || {}
    if (data.code === 86101) return { status: 'pending' }
    if (data.code === 86090) return { status: 'scanned' }
    if (data.code === 86038) return { status: 'expired' }
    if (data.code !== 0) throw new BiliError(data.message || `扫码登录错误 ${data.code}`, `LOGIN_${data.code}`)
    const values = {}
    for (const line of getSetCookie(response.headers)) {
      const pair = line.split(';', 1)[0]
      const index = pair.indexOf('=')
      if (index > 0) values[pair.slice(0, index)] = pair.slice(index + 1)
    }
    if (data.url) {
      const params = new URL(data.url).searchParams
      for (const [key, value] of params) if (!values[key]) values[key] = value
    }
    const credential = parseCredential(values)
    if (data.refresh_token) credential.refreshToken = data.refresh_token
    credential.loginTimestamp = Date.now()
    if (!credential.sessdata || !credential.biliJct) {
      throw new BiliError('扫码成功响应里没有完整登录凭据', 'LOGIN_CREDENTIAL_MISSING')
    }
    return { status: 'success', credential }
  }

  async deviceCookies() {
    const data = await this.request('https://api.bilibili.com/x/frontend/finger/spi')
    return { buvid3: data.b_3 || '', buvid4: data.b_4 || '' }
  }

  async account() {
    const nav = await this.request('https://api.bilibili.com/x/web-interface/nav', { requireAuth: true })
    if (!nav.isLogin) throw new BiliError('B站登录态已失效，请重新扫码', 'AUTH_EXPIRED')
    return { mid: String(nav.mid), name: nav.uname, face: nav.face }
  }

  async notificationSettings() {
    const data = await this.request('https://api.vc.bilibili.com/link_setting/v1/link_setting/get', {
      requireAuth: true,
      query: {
        msg_notify: 1, show_unfollowed_msg: 1, is_group_fold: 1,
        set_at: 0, set_reply: 0, set_like: 0, build: 0, mobi_app: 'web',
      },
    })
    return {
      msgNotify: Number(data.msg_notify), setAt: Number(data.set_at),
      setComment: Number(data.set_comment), receiveUnfollow: Number(data.receive_unfollow_msg),
    }
  }

  async resolveVideo(input) {
    if (input && typeof input === 'object' && (input.bvid || input.aid)) {
      return input.bvid ? { bvid: input.bvid } : { aid: String(input.aid) }
    }
    const id = parseVideoId(input)
    if (id.shortUrl) {
      const response = await this.fetchResponse(id.shortUrl, { headers: { 'User-Agent': USER_AGENT } })
      return parseVideoId(response.url)
    }
    return id
  }

  async video(input) {
    const id = await this.resolveVideo(input)
    const url = new URL('https://api.bilibili.com/x/web-interface/view')
    for (const [key, value] of Object.entries(id)) url.searchParams.set(key, value)
    const data = await this.request(url)
    return {
      aid: String(data.aid), bvid: data.bvid, cid: String(data.cid), title: stripHtml(data.title),
      description: data.desc || '', owner: data.owner?.name || '', ownerMid: String(data.owner?.mid || ''),
      duration: data.duration || 0, pubdate: data.pubdate || 0,
      url: `https://www.bilibili.com/${data.bvid}`,
    }
  }

  async searchVideos(keyword, page = 1) {
    const query = await this.sign({ search_type: 'video', keyword, page, page_size: 20, order: 'pubdate' })
    const data = await this.request(`https://api.bilibili.com/x/web-interface/wbi/search/type?${query}`)
    return (data.result || []).filter(item => item.type === 'video' || item.bvid).map(item => ({
      aid: String(item.aid ?? item.id ?? ''), bvid: item.bvid, title: stripHtml(item.title),
      description: item.description || '', owner: item.author || '', ownerMid: String(item.mid || ''),
      duration: item.duration || '', pubdate: item.pubdate || 0,
      url: `https://www.bilibili.com/${item.bvid}`,
    }))
  }

  async videoTags(aid) {
    const data = await this.request('https://api.bilibili.com/x/tag/archive/tags', { query: { aid } })
    const list = Array.isArray(data) ? data : data?.tags || []
    return list.map(item => item?.tag_name).filter(Boolean).slice(0, 8)
  }

  async subtitles(video) {
    const url = new URL('https://api.bilibili.com/x/player/v2')
    url.searchParams.set('bvid', video.bvid)
    url.searchParams.set('cid', video.cid)
    const data = await this.request(url)
    const tracks = data?.subtitle?.subtitles || []
    if (!tracks.length) return { available: false, text: '' }
    const track = tracks.find(item => /zh|中文/.test(`${item.lan}${item.lan_doc}`)) || tracks[0]
    const subtitleUrl = track.subtitle_url?.startsWith('//') ? `https:${track.subtitle_url}` : track.subtitle_url
    const { json } = await this.rawRequest(new URL(subtitleUrl))
    const text = (json.body || []).map(item => item.content).join('\n')
    return { available: true, language: track.lan_doc || track.lan, text }
  }

  async comments(aid, { page = 1, sort = 2, count = 20 } = {}) {
    const data = await this.request('https://api.bilibili.com/x/v2/reply', {
      query: { type: 1, oid: aid, pn: page, ps: count, sort },
    })
    return (data.replies || []).map(normalizeComment).filter(Boolean)
  }

  async commentThread(aid, root, page = 1) {
    const data = await this.request('https://api.bilibili.com/x/v2/reply/reply', {
      query: { type: 1, oid: aid, root, pn: page, ps: 30 },
    })
    return {
      root: normalizeComment(data.root),
      replies: (data.replies || []).map(normalizeComment).filter(Boolean),
    }
  }

  async postComment({ aid, message, root = '0', parent = '0' }) {
    const text = String(message || '').trim()
    if (!text) throw new BiliError('评论正文为空', 'EMPTY_COMMENT')
    const credential = await this.getCredentials()
    if (!credential?.biliJct) throw new BiliError('登录凭据缺少 bili_jct', 'CSRF_MISSING')
    return this.request('https://api.bilibili.com/x/v2/reply/add', {
      method: 'POST', requireAuth: true,
      form: {
        oid: aid, type: 1, message: text, root, parent, plat: 1,
        csrf: credential.biliJct, csrf_token: credential.biliJct,
        ordering: 'heat', jsonp: 'jsonp', gaia_source: 'main_web',
        statistics: JSON.stringify({ appId: 100, platform: 5 }),
      },
    })
  }
}
