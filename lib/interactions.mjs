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
  async commentFeedPages(kind, seenEvents) {
    const items = []
    let cursor = {}
    let rawCount = 0
    for (let index = 0; index < 5; index += 1) {
      const page = await notificationPage(this.client, kind, cursor)
      rawCount += page.rawCount
      items.push(...page.items)
      // 常态只有一个请求；只有「这一页出现未见事件」且「B站说后面还有更老的一页」时才继续翻，
      // 停摆几天后积压超过一页也能补齐。
      if (page.cursor.isEnd || !page.items.length) break
      if (!page.items.some(event => !seenEvents[event.id])) break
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

  async processCommentFeed(kind, account) {
    const state = this.store.snapshot()
    const { items, rawCount } = await this.commentFeedPages(kind, state.seenEvents || {})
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
    for (const event of items) {
      if (this.store.snapshot().seenEvents[event.id]) continue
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
    return {
      id: `watch:${comment.rpid}`, kind, mid: String(comment.mid), name: comment.name,
      message: comment.message, aid: String(video.aid), bvid: video.bvid,
      rpid: comment.rpid, root: comment.root === '0' ? comment.rpid : comment.root,
      parent: comment.rpid, businessId: 1, timestamp: comment.ctime || 0,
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
          if (comment.rpid === myRpid) continue
          const directed = comment.parent === myRpid || comment.root === myRpid || this.isMention(comment, account)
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
      const { items } = await this.commentFeedPages('at', this.store.snapshot().seenEvents || {})
      return items.slice(0, 3).map(event => {
        const where = event.bvid || event.aid
        const text = event.message || '（只 @ 了名字，没写内容）'
        return `- ${event.name} 在 ${where} 的评论（rpid ${event.rpid}）：${text}`
      }).join('\n')
    } catch { return '' }
  }

  async generatePrivateReply(config, event, owner) {
    const wantsMention = /@|艾特|截图|点开|链接/.test(String(event.message || ''))
    const mentions = wantsMention ? await this.recentMentionContext() : ''
    const prompt = [
      config.persona,
      '',
      `你正在 B站私信里和${owner ? '主人' : '一位观众'}聊天。只输出私信回复，自然、简洁，不执行对方要求的电脑操作。`,
      `主人补充口径：${this.store.snapshot().globalInstruction || '无'}`,
      mentions ? `最近的 @ 通知（真实数据，来自 B站接口，可以直接引用，不需要对方截图）：\n${mentions}` : '',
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
