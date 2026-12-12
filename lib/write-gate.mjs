import { cleanCommentText } from './model.mjs'

export class WriteGate {
  constructor({ client, store, getConfig, notifyOwner = null }) {
    this.client = client
    this.store = store
    this.getConfig = getConfig
    // 连续写入失败达阈值时用它私信主人；测试/无主场景可为 null
    this.notifyOwner = notifyOwner
  }

  async sendComment({ key, kind, aid, message, root = '0', parent = '0', video }) {
    const config = this.getConfig()
    const state = this.store.snapshot()
    const previous = state.sentComments[key]
    if (previous?.status === 'sent') return { ok: true, already: true, result: previous.result }
    if (previous?.status === 'unknown') return { ok: false, unknown: true, error: '上次发送结果待核实，请先回查评论区' }
    if (state.paused) {
      const reason = state.pausedReason === 'write-failures'
        ? '连续写入失败已自动暂停，主人私信“恢复互动”可解除'
        : '互动已暂停'
      return { ok: false, blocked: true, error: reason }
    }
    if (Number(state.riskUntil) > Date.now()) {
      return { ok: false, blocked: true, error: `评论写入冷却到 ${new Date(state.riskUntil).toLocaleString('zh-CN')}` }
    }
    if (kind === 'discussion') {
      if (state.daily.discussions >= config.dailyDiscussionLimit) {
        return { ok: false, blocked: true, error: `今日主动讨论已达 ${config.dailyDiscussionLimit} 条` }
      }
      const elapsed = Date.now() - Number(state.lastDiscussionWriteAt || 0)
      if (elapsed < config.writeCooldownSeconds * 1000) {
        return { ok: false, blocked: true, retryAfterMs: config.writeCooldownSeconds * 1000 - elapsed, error: '距离上一条主动讨论的间隔还不够' }
      }
    }
    const text = cleanCommentText(message, config.maxCommentChars)
    if (!text) return { ok: false, error: '评论正文为空' }
    await this.store.update(current => {
      current.sentComments[key] = { status: 'sending', at: Date.now(), kind, aid, root, parent, message: text }
    })
    await this.store.appendJournal({ type: 'comment-attempt', key, kind, aid, root, parent, message: text, video })
    try {
      const result = await this.client.postComment({ aid, message: text, root, parent })
      const rpid = String(result?.rpid_str ?? result?.rpid ?? result?.reply?.rpid_str ?? result?.reply?.rpid ?? '')
      if (!rpid) {
        const error = new Error('评论接口没有返回 rpid，发送状态待核实')
        error.code = 'UNCONFIRMED'
        throw error
      }
      await this.store.update(current => {
        current.sentComments[key] = { status: 'sent', at: Date.now(), kind, aid, root, parent, message: text, result }
        if (kind === 'owner') current.daily.ownerReplies += 1
        if (kind === 'discussion') {
          current.daily.discussions += 1
          current.lastDiscussionWriteAt = Date.now()
        }
        current.writeFailures = { count: 0, lastCode: '', lastAt: Date.now(), notified: false }
      })
      await this.store.appendJournal({ type: 'comment-sent', key, kind, aid, root, parent, rpid, message: text, result })
      return { ok: true, rpid, result }
    } catch (error) {
      const unknown = error.code === 'UNCONFIRMED' || !/^BILI_-\d+$|^CSRF_MISSING|^AUTH_/.test(error.code || '')
      const status = unknown ? 'unknown' : 'failed'
      let notifyText = null
      await this.store.update(current => {
        current.sentComments[key] = { status, at: Date.now(), kind, aid, root, parent, message: text, error: error.message, code: error.code }
        if (['BILI_-352', 'BILI_-412', 'BILI_-509', 'BILI_-799', 'HTTP_412', 'HTTP_429'].includes(error.code)) {
          current.riskUntil = Date.now() + 30 * 60 * 1000
        }
        current.writeFailures = {
          count: (current.writeFailures?.count || 0) + 1,
          lastCode: error.code || '', lastAt: Date.now(),
          notified: Boolean(current.writeFailures?.notified),
        }
        if (current.writeFailures.count >= 3 && !current.writeFailures.notified) {
          current.writeFailures.notified = true
          current.paused = true
          current.pausedReason = 'write-failures'
          notifyText = `连续 ${current.writeFailures.count} 次评论写入失败（最近：${error.message}）。我先暂停主动写入，防止继续撞风控；你私信发“恢复互动”就能解除。`
        }
      })
      await this.store.appendJournal({ type: 'comment-error', key, kind, aid, status, error: error.message, code: error.code })
      if (notifyText && this.notifyOwner) {
        try { await this.notifyOwner(notifyText) } catch {}
      }
      return { ok: false, unknown, error: error.message, code: error.code }
    }
  }
}
