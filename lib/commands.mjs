import fs from 'node:fs/promises'
import path from 'node:path'
import { beijingDay } from './store.mjs'

export function parseOwnerCommand(text) {
  const value = String(text || '').trim()
  if (/^(?:\/help|帮助|命令|你能做什么)$/i.test(value)) return { type: 'help' }
  if (/^(?:\/pause|暂停互动|暂停评论|停止互动|别回了)$/i.test(value)) return { type: 'pause' }
  if (/^(?:\/resume|恢复互动|恢复评论|继续互动)$/i.test(value)) return { type: 'resume' }
  if (/^(?:\/status|状态|运行状态|现在什么情况)$/i.test(value)) return { type: 'status' }
  if (/^(?:今天看了什么|今日总结|今天看了啥)$/i.test(value)) return { type: 'today' }
  if (/^(?:\/report|日报|发日报|把日报发我)$/i.test(value)) return { type: 'report' }
  const run = value.match(/^(?:\/run|刷一轮|去刷一轮)(?:\s+([\s\S]+))?$/i)
  if (run) return { type: 'run', argument: String(run[1] || '').trim() }
  const instruction = value.match(/^(?:补充指令|追加指令|以后回复|以后回答|记住偏好)[:：\s]*([\s\S]+)$/)
  if (instruction?.[1]?.trim()) return { type: 'instruction', argument: instruction[1].trim() }
  return { type: 'chat', argument: value }
}

export function statusMessage(state, account) {
  return [
    `账号：${account?.name || '未登录'}${account?.mid ? `（${account.mid}）` : ''}`,
    `互动：${state.paused ? '已暂停' : '运行中'}`,
    `今天：主人回复 ${state.daily.ownerReplies} 条，主动讨论 ${state.daily.discussions} 条，私信指令 ${state.daily.privateCommands} 条`,
    `记录：已识别事件 ${Object.keys(state.seenEvents).length} 条，看过视频 ${Object.keys(state.seenVideos).length} 个`,
    state.lastPoll?.error ? `最近错误：${state.lastPoll.error}` : '最近轮询正常',
  ].join('\n')
}

export async function executeOwnerCommand(command, { store, account, actions = {} }) {
  switch (command.type) {
    case 'pause':
      await store.update(state => { state.paused = true })
      await store.appendJournal({ type: 'control', action: 'pause' })
      return '已暂停新的评论互动。私信控制仍然保留，发“恢复互动”就能继续。'
    case 'resume':
      await store.update(state => {
        state.paused = false
        state.pausedReason = ''
        state.riskUntil = 0
        if (state.writeFailures) state.writeFailures = { count: 0, lastCode: '', lastAt: Date.now(), notified: false }
      })
      await store.appendJournal({ type: 'control', action: 'resume' })
      return '已恢复互动，下一轮轮询会继续处理 @ 和回复。'
    case 'status': return statusMessage(store.snapshot(), account)
    case 'help': return '可以直接发：\n暂停互动 / 恢复互动\n状态\n刷一轮 关键词\n今天看了什么 / 把日报发我\n补充指令：以后回复短一点\n也可以直接和我聊天。'
    case 'instruction':
      await store.update(state => {
        state.globalInstruction = `${state.globalInstruction ? `${state.globalInstruction}\n` : ''}${command.argument}`.slice(-4000)
      })
      await store.appendJournal({ type: 'control', action: 'instruction', text: command.argument })
      return `记住了：${command.argument}\n之后的回复和讨论会带上这个要求。`
    case 'run': {
      if (!actions.startRound) return '刷视频模块还没有接上。'
      const result = await actions.startRound(command.argument)
      return result?.message || (result?.started ? `开始刷一轮${command.argument ? `「${command.argument}」` : ''}，结束后我私信告诉你。` : '上一轮还在跑，等它结束再开。')
    }
    case 'today':
    case 'report': {
      try {
        const file = path.join(store.dataDir, 'reports', `${beijingDay()}.md`)
        const text = await fs.readFile(file, 'utf8')
        return text.trim() || '今天的日报还是空的。'
      } catch { return '今天还没有日报。可以发“刷一轮”让我现在去。' }
    }
    default: return null
  }
}
