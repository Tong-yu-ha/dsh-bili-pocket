import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PocketStore } from '../lib/store.mjs'
import { WriteGate } from '../lib/write-gate.mjs'
import { DiscussionRunner } from '../lib/discussion.mjs'

test('刷视频后选择真实评论参与讨论并生成日报', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-discussion-'))
  const store = await new PocketStore(dir).init()
  const sent = []
  const client = {
    async searchVideos() { return [{ bvid: 'BV1xx411c7XX', title: '候选标题', owner: 'UP' }] },
    async video() { return { aid: '100', bvid: 'BV1xx411c7XX', cid: '1', title: '真实标题', description: '真实简介', owner: 'UP', url: 'https://www.bilibili.com/BV1xx411c7XX' } },
    async sign() { return 'signed=1' },
    async request(url) {
      const target = String(url)
      if (target.includes('/x/player/wbi/v2')) return { subtitle: { subtitles: [] } }
      if (target.includes('/x/v2/reply/wbi/main')) return {
        replies: [{ rpid_str: '22', oid: 100, root_str: '0', parent_str: '0', member: { mid: '8', uname: '观众' }, content: { message: '这个实现为什么要保持顺序？' } }],
        cursor: { is_end: true, all_count: 1 },
      }
      throw new Error(`unexpected ${target}`)
    },
    async postComment(input) { sent.push(input); return { rpid_str: '99' } },
  }
  const config = {
    autoDiscuss: true, allowTopLevel: true, searchVideoLimit: 5, perRoundDiscussionLimit: 3,
    dailyDiscussionLimit: 10, writeCooldownSeconds: 0, maxCommentChars: 500,
    keywords: '测试', persona: '简洁讨论', provider: 'mock', model: 'mock',
  }
  const ctx = {
    llm: { async *stream() {
      yield { type: 'text-delta', index: 0, text: '{"action":"reply","rpid":"22","message":"因为同一批事件需要按顺序落盘，否则后到的可能先写。"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } },
    get() { return undefined },
  }
  const writeGate = new WriteGate({ client, store, getConfig: () => config })
  const runner = new DiscussionRunner({ ctx, client, store, writeGate, getConfig: () => config, getAccount: async () => ({ mid: '9' }) })
  const result = await runner.runRound('测试')
  assert.equal(result.sent, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].root, '22')
  assert.equal(sent[0].parent, '22')
  const report = await fs.readFile(result.report, 'utf8')
  assert.match(report, /真实标题/)
  assert.match(report, /因为同一批事件/)
  const second = await runner.runRound('测试')
  assert.equal(second.sent, 0)
  assert.equal(sent.length, 1)
  await fs.rm(dir, { recursive: true, force: true })
})
