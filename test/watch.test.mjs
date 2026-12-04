import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PocketStore } from '../lib/store.mjs'
import { WriteGate } from '../lib/write-gate.mjs'
import { InteractionService } from '../lib/interactions.mjs'

test('通知漏报时巡检发现主人 @，跨通道 rpid 去重', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-watch-'))
  const store = await new PocketStore(dir).init()
  await store.update(state => { state.seenVideos.BV1xx411c7XX = { at: Date.now(), title: '看过视频' } })
  const sent = []
  let commentReads = 0
  const oldRaw = { rpid_str: '10', oid: 100, member: { mid: '7', uname: '别人' }, content: { message: '普通讨论' } }
  const newRaw = { rpid_str: '22', oid: 100, member: { mid: '8', uname: '主人' }, content: { message: '@大肥鱼梦月 这个怎么理解？', members: [] } }
  const client = {
    async video() { return { aid: '100', bvid: 'BV1xx411c7XX', cid: '1', title: '看过视频', description: '', owner: 'UP' } },
    async sign() { return 'signed=1' },
    async request(url) {
      if (String(url).includes('/x/v2/reply/wbi/main')) {
        commentReads += 1
        return { replies: commentReads === 1 ? [oldRaw] : [oldRaw, newRaw], cursor: { is_end: true } }
      }
      throw new Error('unexpected request')
    },
    async subtitles() { return { available: false, text: '' } },
    async commentThread() { return { root: newRaw, replies: [] } },
    async postComment(input) { sent.push(input); return { rpid_str: '99' } },
    async getCredentials() { return { sessdata: 's', biliJct: 'c' } },
  }
  const config = {
    ownerUid: '8', autoReplyOwner: true, autoReplyOthers: true, maxCommentChars: 500,
    dailyDiscussionLimit: 10, writeCooldownSeconds: 0, persona: '简洁', provider: 'mock', model: 'mock',
  }
  const ctx = { llm: { async *stream() {
    yield { type: 'text-delta', index: 0, text: '这是视频语境里的回答' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } }, get() { return undefined } }
  const writeGate = new WriteGate({ client, store, getConfig: () => config })
  const service = new InteractionService({ ctx, client, store, writeGate, getConfig: () => config, getAccount: async () => ({ mid: '9', name: '大肥鱼梦月' }) })
  const account = { mid: '9', name: '大肥鱼梦月' }

  assert.equal(await service.processWatchlist(account), 0)
  service.lastWatchAt = 0
  assert.equal(await service.processWatchlist(account), 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].root, '22')
  assert.equal(sent[0].parent, '22')

  const duplicate = await service.handleCommentEvent({
    id: 'at:notification-1', kind: 'at', mid: '8', name: '主人', message: newRaw.content.message,
    aid: '100', bvid: 'BV1xx411c7XX', rpid: '22', root: '22', parent: '22', businessId: 1,
  }, account)
  assert.equal(duplicate.already, true)
  assert.equal(sent.length, 1)
  await fs.rm(dir, { recursive: true, force: true })
})
