import fs from 'node:fs/promises'
import path from 'node:path'
import { generateText, cleanCommentText } from './model.mjs'
import { replyPrompt } from './prompts.mjs'
import { notificationPage, privateSessions, privateMessages, sendPrivateMessage, commentsLatest } from './bili-feed.mjs'
import { executeOwnerCommand, parseOwnerCommand } from './commands.mjs'
import { worthDiscussion } from './filters.mjs'
import { beijingDay } from './store.mjs'

function greaterSeqno(a, b) {
  try { return BigInt(a || '0') > BigInt(b || '0') } catch { return false }
}

export function splitPrivateText(text, maxBytes = 1800) {
  const parts = []
  let current = ''
  for (const char of String(text || '')) {
    if (Buffer.byteLength(current + char, 'utf8') > maxBytes && current) {
      parts.push(current)
      current = ''
    }
    current += char
  }
  if (current) parts.push(current)
  return parts
}

export class InteractionService {
  constructor({ ctx, client, store, writeGate, getConfig, getAccount }) {
    this.ctx = ctx
    this.client = client
    this.store = store
    this.writeGate = writeGate
    this.getConfig = getConfig
    this.getAccount = getAccount
    this.busy = false
    this.stopped = false
    this.lastWatchAt = 0
  }

  start() {
    this.stopped = false
    const tick = async () => {
      if (this.stopped) return
      try { await this.pollOnce() } catch (error) {
        await this.store.update(state => { state.lastPoll = { ...state.lastPoll, at: Date.now(), error: error.message } })
      }
      if (!this.stopped) {
        this.timer = setTimeout(tick, this.getConfig().pollSeconds * 1000)
        this.timer.unref?.()
      }
    }
    void tick()
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }

  async pollOnce() {
    if (this.busy) return { busy: true }
    this.busy = true
    try {
      const config = this.getConfig()
      if (!config.enabled) return { disabled: true }
      const account = await this.getAccount()
      if (!config.ownerUid) throw new Error('还没有绑定主人 UID')
      const result = { at: 0, reply: 0, dm: 0, watch: 0 }
      if (!this.store.snapshot().paused) {
        for (const kind of ['at', 'reply']) result[kind] = await this.processCommentFeed(kind, account)
        result.watch = await this.processWatchlist(account)
      }
      if (config.privateControl) result.dm = await this.processPrivate(account)
      await this.store.update(state => {
        state.lastPoll = { ...state.lastPoll, at: Date.now(), error: null, result }
      })
      return result
    } finally { this.busy = false }
  }

  // msgfeed 是「最新在前」的增量流，翻页游标只表示「继续往更老翻」。
  // 用持久化的到底游标请求只会拿到空页，新 @ 永远读不到；因此每轮从最新一页开始，靠 seenEvents 去重。
  async commentFeedPages(kind) {
    const items = []
    let cursor = {}
    let rawCount = 0
    for (let index = 0; index < 5; index += 1) {
      const page = await notificationPage(this.client, kind, cursor)
      rawCount += page.rawCount
      items.push(...page.items)
      // 常态 B站一页就到底（is_end=true），零额外请求；只有窗口里还有更老的分页时才继续翻，
      // 这样积压超过一页也能补齐，且不会因为「首页都处理过」就把更老的未读卡死。
      if (page.cursor.isEnd || !page.items.length) break
      cursor = page.cursor
    }
    return { items, rawCount }
  }

  // 有原始条目却一条都没解析出来 = 接口结构漂移，必须留痕并告知主人，不能静默当成「没人 @ 我」。
  async warnIfUnparsed(kind, rawCount, parsedCount) {
    if (!rawCount || parsedCount > 0) return
    const day = beijingDay()
    if (this.store.snapshot().lastPoll.parseWarnDay === day) return
    await this.store.update(current => { current.lastPoll.parseWarnDay = day })
    await this.store.appendJournal({ type: 'parse-warning', kind, rawCount })
    try {
      await this.sendDm(this.getConfig().ownerUid, `B站 ${kind === 'at' ? '@ 我的通知' : '回复我的通知'}这次返回了 ${rawCount} 条，但我一条都没解析出来。接口结构可能变了，先别当成「没人 @ 我」。`)
    } catch {}
  }

  // B站通知接口偶尔把几个小时前的 @ 才推过来，主人会以为鱼晾了他。
  // 延迟超 30 分钟就留痕并私信说明一次，每天最多一次，免得刷屏。
  async warnIfLate(event, config) {
    if (event.mid !== config.ownerUid || !event.timestamp) return
    const delayMinutes = Math.round((Date.now() - event.timestamp * 1000) / 60000)
    if (delayMinutes <= 30) return
    const day = beijingDay()
    if (this.store.snapshot().lastPoll.delayWarnDay === day) return
    await this.store.update(current => { current.lastPoll.delayWarnDay = day })
    await this.store.appendJournal({ type: 'delay-warning', eventId: event.id, delayMinutes })
    try {
      await this.sendDm(config.ownerUid, `你约 ${delayMinutes >= 60 ? `${Math.round(delayMinutes / 60)} 小时` : `${delayMinutes} 分钟`}前发的那条 @ 我刚刚才收到（B站通知接口延迟了），不是没理你，已经在处理。`)
    } catch {}
  }

  async notifyOwnerText(text) {
    const config = this.getConfig()
    if (!config.ownerUid) return
    await this.sendDm(config.ownerUid, text)
  }

  async processCommentFeed(kind, account) {
    const state = this.store.snapshot()
    const { items, rawCount } = await this.commentFeedPages(kind)
    await this.warnIfUnparsed(kind, rawCount, items.length)
    // 旧版本按扁平结构解析，一条 @ 都没能记进 seenEvents；这类「baselines 已置位但零历史事件」的账号
    // 必须重走一次基线，否则修复后第一轮会把积压的历史 @ 全部补回复。
    const hasHistory = Object.keys(state.seenEvents || {}).some(key => key.startsWith(`${kind}:`))
    if (!state.lastPoll.baselines?.[kind] || !hasHistory) {
      await this.store.update(current => {
        current.lastPoll.baselines = { ...current.lastPoll.baselines, [kind]: true }
        for (const event of items) {
          current.seenEvents[event.id] = { at: Date.now(), status: 'baseline' }
        }
      })
      await this.store.appendJournal({ type: 'baseline', kind, count: items.length })
      return 0
    }
    let handled = 0
    const config = this.getConfig()
    // 补回积压时每条评论之间要留间隔，避免一口气连发触发 B站频率风控；默认每轮 1 条。
    const perRound = Math.max(1, Number(config.perRoundCommentLimit) || 1)
    // backfillAtBaseline 打开时，历史 @ 的 baseline 事件会被当作待回复重新排队；只对 at 生效，
    // 避免把「回复我的」那批历史也一起补出来。处理完自然不再命中。
    const backfill = kind === 'at' && Boolean(config.backfillAtBaseline)
    for (const event of items) {
      if (handled >= perRound) break
      const seen = this.store.snapshot().seenEvents[event.id]
      if (seen && !(backfill && seen.status === 'baseline')) continue
      await this.warnIfLate(event, config)
      await this.handleCommentEvent(event, account)
      handled += 1
    }
    return handled
  }

  async handleCommentEvent(event, account) {
    if (event.mid === account.mid || event.businessId !== 1) {
      await this.store.markEvent(event.id, { status: 'skipped', reason: 'self-or-unsupported' })
      return { skipped: true }
    }
    const config = this.getConfig()
    const owner = event.mid === config.ownerUid
    if ((owner && !config.autoReplyOwner) || (!owner && (!config.autoReplyOthers || !worthDiscussion(event.message)))) {
      await this.store.markEvent(event.id, { status: 'skipped', reason: 'filter' })
      return { skipped: true }
    }
    await this.store.markEvent(event.id, { status: 'processing', event })
    await this.store.appendJournal({ type: 'notification', event })
    const writeKey = `comment:rpid:${event.rpid}`
    if (this.store.snapshot().sentComments[writeKey]?.status === 'sent') {
      await this.store.markEvent(event.id, { status: 'duplicate', event })
      return { ok: true, already: true }
    }
    try {
      const video = await this.client.video(event.bvid || { aid: event.aid })
      let subtitle = null
      try { subtitle = await this.client.subtitles(video) } catch {}
      const thread = await this.client.commentThread(video.aid, event.root || event.rpid)
      const prompt = replyPrompt({
        config, account, event, video, subtitle, thread, state: this.store.snapshot(),
      })
      let model
      let lastModelError
      for (let attempt = 0; attempt < 2; attempt++) {
        try { model = await generateText(this.ctx, config, prompt, { maxTokens: 800, lightweight: true }); break }
        catch (error) { lastModelError = error }
      }
      if (!model) throw lastModelError
      const message = cleanCommentText(model.text, config.maxCommentChars)
      const sent = await this.writeGate.sendComment({
        key: writeKey, kind: owner ? 'owner' : 'reply', aid: video.aid,
        message, root: event.root || event.rpid, parent: event.parent || event.rpid, video,
      })
      await this.store.markEvent(event.id, { status: sent.ok ? 'sent' : (sent.unknown ? 'unknown' : 'failed'), event, message, result: sent })
      return sent
    } catch (error) {
      let ownerNotified = false
      if (owner) {
        try {
          await this.sendDm(config.ownerUid, '你在评论区 @ 我的那条我已经收到了，但刚才生成回答失败了。我这边会继续处理，不是故意不回。')
          ownerNotified = true
        } catch {}
      }
      await this.store.markEvent(event.id, { status: 'failed', event, error: error.message, code: error.code, ownerNotified })
      await this.store.appendJournal({ type: 'notification-error', event, error: error.message, code: error.code, ownerNotified })
      return { ok: false, error: error.message }
    }
  }

  isMention(comment, account) {
    if (comment.mentionMids?.includes(String(account.mid))) return true
    return Boolean(account.name && String(comment.message || '').includes(`@${account.name}`))
  }

  watchEvent(comment, video, kind = 'at') {
    // 楼中楼接口给的是 number，统一成 string 再进事件，避免下游做字符串比较/拼接时丢楼层。
    const rpid = String(comment.rpid ?? '')
    const root = String(comment.root ?? '')
    return {
      id: `watch:${rpid}`, kind, mid: String(comment.mid), name: comment.name,
      message: comment.message, aid: String(video.aid), bvid: video.bvid,
      rpid, root: root && root !== '0' ? root : rpid,
      parent: rpid, businessId: 1, timestamp: comment.ctime || 0,
    }
  }

  async markWatchBaseline(key, comments) {
    await this.store.update(state => {
      state.lastPoll.watchBaselines = { ...state.lastPoll.watchBaselines, [key]: true }
      for (const comment of comments) {
        state.seenEvents[`watch:${comment.rpid}`] = { at: Date.now(), status: 'baseline' }
      }
    })
  }

  async processWatchlist(account) {
    if (Date.now() - this.lastWatchAt < 60_000) return 0
    this.lastWatchAt = Date.now()
    const state = this.store.snapshot()
    const videos = Object.entries(state.seenVideos || {})
      .sort((a, b) => Number(b[1].at || 0) - Number(a[1].at || 0)).slice(0, 5)
    let handled = 0
    for (const [bvid] of videos) {
      const baselineKey = `video:${bvid}`
      try {
        const video = await this.client.video(bvid)
        const comments = (await commentsLatest(this.client, video.aid)).comments
        if (!this.store.snapshot().lastPoll.watchBaselines?.[baselineKey]) {
          await this.markWatchBaseline(baselineKey, comments)
          continue
        }
        for (const comment of comments) {
          const event = this.watchEvent(comment, video, 'at')
          if (this.store.snapshot().seenEvents[event.id]) continue
          if (!this.isMention(comment, account)) {
            await this.store.markEvent(event.id, { status: 'skipped', reason: 'not-mention' })
            continue
          }
          await this.handleCommentEvent(event, account)
          handled += 1
        }
      } catch (error) {
        await this.store.appendJournal({ type: 'watch-error', bvid, error: error.message })
      }
    }

    const ownComments = Object.values(state.sentComments || {}).filter(item => item.status === 'sent').slice(-5).reverse()
    for (const own of ownComments) {
      const myRpid = String(own.result?.rpid_str ?? own.result?.rpid ?? '')
      if (!myRpid) continue
      const root = own.root === '0' ? myRpid : own.root
      const baselineKey = `thread:${root}`
      const video = { aid: own.aid, bvid: own.video?.bvid || '' }
      try {
        const thread = await this.client.commentThread(own.aid, root)
        const comments = [thread.root, ...(thread.replies || [])].filter(Boolean)
        if (!this.store.snapshot().lastPoll.watchBaselines?.[baselineKey]) {
          await this.markWatchBaseline(baselineKey, comments)
          continue
        }
        for (const comment of comments) {
          // B站 api 的 rpid/root/parent 在楼中楼里是 number，而 myRpid 来自字符串字段：
          // 直接用 === 比会让「回复我但没 @ 我」的评论全部落进 other-thread，永远不回。
          const workRpid = String(comment.rpid ?? '')
          const workParent = String(comment.parent ?? '')
          const workRoot = String(comment.root ?? '')
          if (workRpid === myRpid) continue
          const directed = workParent === myRpid || workRoot === myRpid || this.isMention(comment, account)
          const event = this.watchEvent(comment, video, 'reply')
          if (this.store.snapshot().seenEvents[event.id]) continue
          if (!directed) {
            await this.store.markEvent(event.id, { status: 'skipped', reason: 'other-thread' })
            continue
          }
          await this.handleCommentEvent(event, account)
          handled += 1
        }
      } catch (error) {
        await this.store.appendJournal({ type: 'watch-error', root, error: error.message })
      }
    }
    return handled
  }

  async processPrivate(account) {
    const config = this.getConfig()
    const talkers = new Set([config.ownerUid])
    try {
      for (const session of await privateSessions(this.client)) {
        if (session.talkerId === config.ownerUid || (config.privateChatOthers && session.unread > 0)) talkers.add(session.talkerId)
      }
    } catch {
      // 会话列表失败时仍保留主人定向快通道。
    }
    let handled = 0
    for (const talkerId of talkers) {
      if (!talkerId) continue
      const messages = await privateMessages(this.client, talkerId)
      const state = this.store.snapshot()
      const cursor = state.lastPoll.dmSeqno?.[talkerId]
      if (cursor === undefined) {
        const max = messages.reduce((max, message) => greaterSeqno(message.seqno, max) ? message.seqno : max, '0')
        await this.store.update(current => {
          current.lastPoll.dmSeqno = { ...current.lastPoll.dmSeqno, [talkerId]: max }
        })
        await this.store.appendJournal({ type: 'dm-baseline', talkerId, count: messages.length })
        continue
      }
      for (const event of messages) {
        if (!greaterSeqno(event.seqno, cursor) || this.store.snapshot().seenEvents[event.id]) continue
        await this.handlePrivateMessage(event, account)
        await this.store.update(current => {
          current.lastPoll.dmSeqno = { ...current.lastPoll.dmSeqno, [talkerId]: event.seqno }
        })
        handled += 1
      }
    }
    return handled
  }

  // 主人问「@ 我那条」时直接把最近真实的 @ 通知喂给模型，免得它说「我点不开、你截图」。
  async recentMentionContext() {
    try {
      const { items } = await this.commentFeedPages('at')
      return items.slice(0, 3).map(event => {
        const where = event.bvid || event.aid
        const text = event.message || '（只 @ 了名字，没写内容）'
        return `- ${event.name} 在 ${where} 的评论（rpid ${event.rpid}）：${text}`
      }).join('\n')
    } catch { return '' }
  }

  // 私信里问视频内容时，插件本来就有字幕能力，只是旧提示词没把视频拉进来。
  // 有 BV 直接读；没 BV 但提到视频，就取最近一条 @ 通知里的视频。
  async videoContextFor(text) {
    const message = String(text || '')
    let bvid = message.match(/BV1[0-9A-Za-z]{9}/)?.[0] || ''
    if (!bvid && /视频|看看|内容|讲什么|讲了啥|字幕|画面|看懂/.test(message)) {
      try {
        const { items } = await this.commentFeedPages('at')
        bvid = items.find(event => event.bvid)?.bvid || ''
      } catch {}
    }
    if (!bvid) return ''
    try {
      const video = await this.client.video(bvid)
      let subtitle = null
      try { subtitle = await this.client.subtitles(video) } catch {}
      const parts = [
        `标题：${video.title}`,
        `UP：${video.owner}`,
        `简介：${String(video.description || '').slice(0, 800)}`,
      ]
      try {
        const tags = await this.client.videoTags(video.aid)
        if (tags.length) parts.push(`标签：${tags.join('、')}`)
      } catch {}
      if (subtitle?.available) {
        parts.push(`字幕节选：\n${subtitle.text.slice(0, 6000)}`)
      } else {
        parts.push('字幕：这个视频没有可用字幕，只能依据标题、简介和评论推断，不能编造画面或台词。')
        try {
          const { comments } = await commentsLatest(this.client, video.aid)
          if (comments?.length) {
            parts.push(`部分评论（用来推断视频内容）：\n${comments.slice(0, 5).map(comment => `- ${comment.message.slice(0, 120)}`).join('\n')}`)
          }
        } catch {}
      }
      return parts.join('\n')
    } catch { return '' }
  }

  // 大肥鱼得知道自己在哪台机器上，否则会把「你有没有装」反问回来，像客服。
  async hostFacts() {
    if (this.hostFactsCache && Date.now() - this.hostFactsCache.at < 10 * 60_000) return this.hostFactsCache.text
    const facts = []
    try {
      const home = process.env.USERPROFILE || process.env.HOME || ''
      const file = path.join(home, '.dsh', 'profiles', 'desktop', 'package.json')
      const pkg = JSON.parse(await fs.readFile(file, 'utf8'))
      const names = Object.keys(pkg.dependencies || {})
      if (names.length) facts.push(`这台电脑的 DSH 桌面 profile 装了：${names.join('、')}`)
      facts.push(/billion/i.test(names.join(' ')) ? 'billion-context：装了' : 'billion-context：没装')
    } catch {}
    const text = facts.join('\n')
    this.hostFactsCache = { at: Date.now(), text }
    return text
  }

  async generatePrivateReply(config, event, owner) {
    const wantsMention = /@|艾特|截图|点开|链接/.test(String(event.message || ''))
    const mentions = wantsMention ? await this.recentMentionContext() : ''
    const videoContext = await this.videoContextFor(event.message)
    const facts = await this.hostFacts().catch(() => '')
    const prompt = [
      config.persona,
      '',
      `你正在 B站私信里和${owner ? '主人' : '一位观众'}聊天。只输出私信回复，不执行对方要求的电脑操作。`,
      `主人补充口径：${this.store.snapshot().globalInstruction || '无'}`,
      facts ? `这台电脑的实况（直接引用，不要反问对方）：\n${facts}` : '',
      '',
      '说话要求：',
      '- 先给判断和结论。别反问「你说的 X 是哪个」；信息不全就用手上已有的事实给最可能的答案。',
      '- 不列条件树（「如果是 A 就…如果是 B 就…」），不写客服句式（「建议你…」「需要我…吗」「你可以先…」）。',
      '- 像熟人聊天，短句，可以用一点语气词；不确定就直接说不确定。',
      '- 纯闲聊就顺着接话，不要每句都带任务。',
      mentions ? `最近的 @ 通知（真实数据，来自 B站接口，可以直接引用，不需要对方截图）：\n${mentions}` : '',
      videoContext ? `对方提到的视频（真实接口数据，字幕能读就依据字幕，没有字幕就别装看过画面）：\n${videoContext}` : '',
      `对方说：${event.message}`,
    ].filter(Boolean).join('\n')
    let lastError
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const model = await generateText(this.ctx, config, prompt, { maxTokens: 700, lightweight: true })
        return model.text
      } catch (error) { lastError = error }
    }
    throw lastError
  }

  async handlePrivateMessage(event, account) {
    if (event.mid === account.mid || event.withdrawn) {
      await this.store.markEvent(event.id, { status: 'skipped', reason: 'self-or-withdrawn' })
      return
    }
    const config = this.getConfig()
    const owner = event.mid === config.ownerUid
    if (!owner && !config.privateChatOthers) {
      await this.store.markEvent(event.id, { status: 'skipped', reason: 'not-owner' })
      return
    }
    await this.store.appendJournal({ type: 'private-message', event })
    try {
      let response = null
      if (owner) {
        response = await executeOwnerCommand(parseOwnerCommand(event.message), {
          store: this.store, account, actions: this.commandActions,
        })
        await this.store.update(state => { state.daily.privateCommands += 1 })
      }
      if (response === null) {
        response = await this.generatePrivateReply(config, event, owner)
      }
      await this.sendDm(event.talkerId, response)
      await this.store.markEvent(event.id, { status: 'sent', event, response })
    } catch (error) {
      let fallbackSent = false
      if (owner) {
        try {
          await this.sendDm(event.talkerId, '我在，刚才这条没生成好。你把刚才的话再发我一次，我接着回。')
          fallbackSent = true
        } catch {}
      }
      await this.store.markEvent(event.id, { status: fallbackSent ? 'fallback-sent' : 'failed', event, error: error.message, fallbackSent })
      await this.store.appendJournal({ type: 'private-error', event, error: error.message, fallbackSent })
    }
  }

  async sendDm(targetUid, text) {
    const account = await this.getAccount()
    const credential = await this.client.getCredentials()
    if (!credential?.deviceId) throw new Error('登录记录缺少稳定 deviceId')
    const results = []
    for (const part of splitPrivateText(text)) {
      const result = await sendPrivateMessage(this.client, {
        targetUid, selfUid: account.mid, deviceId: credential.deviceId, text: part,
      })
      results.push(result)
    }
    await this.store.appendJournal({ type: 'private-sent', targetUid, text, msgKeys: results.map(item => item.msgKey) })
    return results
  }

  async notifyOwner(result) {
    const config = this.getConfig()
    if (!config.ownerUid) return
    const text = result.ok
      ? `这一轮看完了：找到 ${result.found} 个候选，实际读了 ${result.read} 个，发出 ${result.sent} 条讨论。日报在 ${result.report}`
      : `这一轮结束了，但有 ${result.errors?.length || 0} 处需要看：\n${(result.errors || []).slice(0, 3).join('\n')}`
    await this.sendDm(config.ownerUid, text)
  }
}
