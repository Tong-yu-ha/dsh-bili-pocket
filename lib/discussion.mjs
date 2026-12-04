import fs from 'node:fs/promises'
import path from 'node:path'
import { generateText } from './model.mjs'
import { discussionPrompt, parseDiscussionPlan } from './prompts.mjs'
import { commentsLatest, subtitlesWbi } from './bili-feed.mjs'
import { discussionCandidates } from './filters.mjs'
import { beijingDay } from './store.mjs'
import { keywordList } from './config.mjs'

export async function generateDiscussionPlan(ctx, config, input) {
  let lastError
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const suffix = attempt === 0 ? '' : '\n\n上次输出无法使用。这次只输出一个合法 JSON 对象，正文必须非空，rpid 必须来自候选列表。'
      const model = await generateText(ctx, config, discussionPrompt(input) + suffix, { maxTokens: 700, lightweight: true })
      return parseDiscussionPlan(model.text, input.comments, config.allowTopLevel)
    } catch (error) { lastError = error }
  }
  throw lastError
}

export class DiscussionRunner {
  constructor({ ctx, client, store, writeGate, getConfig, getAccount, onComplete }) {
    this.ctx = ctx
    this.client = client
    this.store = store
    this.writeGate = writeGate
    this.getConfig = getConfig
    this.getAccount = getAccount
    this.onComplete = onComplete
    this.running = false
  }

  startRound(keyword = '') {
    if (this.running) return { started: false, busy: true, message: '上一轮还在跑，等它结束再开。' }
    this.running = true
    const promise = this.perform(keyword)
      .then(async result => {
        if (this.onComplete) await this.onComplete(result)
        return result
      })
      .catch(async error => {
        await this.store.update(state => { state.lastRun = { at: Date.now(), status: 'failed', error: error.message } })
        await this.store.appendJournal({ type: 'round-error', error: error.message })
      })
      .finally(() => { this.running = false })
    this.pending = promise
    return { started: true, message: `开始刷一轮${keyword ? `「${keyword}」` : ''}，结束后私信告诉你。` }
  }

  async runRound(keyword = '') {
    if (this.running) return { ok: false, busy: true, error: '上一轮还在跑' }
    this.running = true
    try { return await this.perform(keyword) } finally { this.running = false }
  }

  async perform(keyword) {
    const config = this.getConfig()
    const account = await this.getAccount()
    const terms = keyword ? [keyword] : keywordList(config)
    if (!terms.length) throw new Error('没有搜索关键词')
    const found = new Map()
    const errors = []
    for (const term of terms) {
      if (found.size >= config.searchVideoLimit) break
      try {
        for (const item of await this.client.searchVideos(term)) {
          if (item.bvid && !found.has(item.bvid)) found.set(item.bvid, item)
          if (found.size >= config.searchVideoLimit) break
        }
      } catch (error) { errors.push(`搜索「${term}」：${error.message}`) }
    }
    const results = []
    let sent = 0
    for (const candidate of found.values()) {
      if (this.store.snapshot().seenVideos[candidate.bvid]) continue
      const entry = { ...candidate, action: 'skip', detail: '' }
      results.push(entry)
      try {
        const video = await this.client.video(candidate.bvid)
        Object.assign(entry, video)
        let subtitle
        try { subtitle = await subtitlesWbi(this.client, video) } catch (error) {
          subtitle = { available: false, text: '', error: error.message }
          entry.subtitleError = error.message
        }
        let comments = []
        try { comments = (await commentsLatest(this.client, video.aid)).comments }
        catch { comments = await this.client.comments(video.aid) }
        const candidates = discussionCandidates(comments, account.mid)
        entry.commentCount = comments.length
        entry.subtitle = subtitle.available ? subtitle.language : '无字幕'
        if (!config.autoDiscuss) entry.detail = '主动讨论已关闭'
        else if (sent >= config.perRoundDiscussionLimit) entry.detail = '本轮讨论额度已用完'
        else if (!candidates.length && !config.allowTopLevel) entry.detail = '没有适合回复的楼层'
        else {
          const plan = await generateDiscussionPlan(this.ctx, config, {
            config, video, subtitle, comments: candidates, state: this.store.snapshot(),
          })
          entry.action = plan.action
          if (plan.action === 'skip') entry.detail = plan.reason || '没有值得参与的话题'
          else {
            const key = `discussion:${video.bvid}`
            const sentResult = await this.writeGate.sendComment({
              key, kind: 'discussion', aid: video.aid, message: plan.message,
              root: plan.root, parent: plan.parent, video,
            })
            entry.detail = sentResult.ok ? `已发送，rpid=${sentResult.rpid}` : sentResult.error
            entry.message = plan.message
            entry.rpid = sentResult.rpid || ''
            entry.sendOk = Boolean(sentResult.ok)
            if (sentResult.ok && !sentResult.already) sent += 1
          }
        }
        await this.store.update(state => {
          state.seenVideos[video.bvid] = { at: Date.now(), title: video.title, action: entry.action, sendOk: entry.sendOk || false }
        })
        await this.store.appendJournal({ type: 'video-read', bvid: video.bvid, title: video.title, action: entry.action, detail: entry.detail })
      } catch (error) {
        entry.action = 'error'
        entry.detail = error.message
        errors.push(`${candidate.bvid}：${error.message}`)
        await this.store.appendJournal({ type: 'video-error', bvid: candidate.bvid, error: error.message })
      }
    }
    const day = beijingDay()
    const markdown = renderReport({ day, keyword, results, errors, sent })
    let previous = ''
    const reportPath = path.join(this.store.dataDir, 'reports', `${day}.md`)
    try { previous = await fs.readFile(reportPath, 'utf8') } catch {}
    const file = await this.store.writeReport(day, previous ? `${previous.trim()}\n\n---\n\n${markdown}` : markdown)
    const result = { ok: errors.length === 0, keyword, found: found.size, read: results.filter(item => item.action !== 'error').length, sent, report: file, results, errors }
    await this.store.update(state => { state.lastRun = { at: Date.now(), status: errors.length ? 'partial' : 'ok', found: result.found, read: result.read, sent, report: file } })
    return result
  }
}

export function renderReport({ day, keyword, results, errors, sent }) {
  const lines = [`# 口袋鱼塘 · ${day}`, '', `> 关键词：${keyword || '按关注方向'}；本轮主动讨论发送 ${sent} 条。`, '']
  for (const item of results) {
    lines.push(`## ${item.bvid} · ${item.title || '读取失败'}`, '', `- 链接：${item.url || `https://www.bilibili.com/${item.bvid}`}`)
    lines.push(`- UP：${item.owner || '未知'}；字幕：${item.subtitle || '未读取'}；评论：${item.commentCount ?? '未读取'}`)
    lines.push(`- 互动：${item.action}；${item.detail || '无'}`)
    if (item.message) lines.push(`- 发送正文：${item.message}`)
    lines.push('')
  }
  if (errors.length) lines.push('## 错误', '', ...errors.map(error => `- ${error}`), '')
  return `${lines.join('\n')}\n`
}
