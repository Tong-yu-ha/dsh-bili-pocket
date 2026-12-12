import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PocketStore } from '../lib/store.mjs'
import { WriteGate } from '../lib/write-gate.mjs'
import { InteractionService } from '../lib/interactions.mjs'

function textModel(text) {
  return {
    llm: {
      async *stream() {
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    get() { return undefined },
  }
}

async function fixture(reply = '这是根据楼层上下文给出的回答') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-interaction-'))
  const store = await new PocketStore(dir).init()
  const sent = []
  const client = {
    async video() { return { aid: '100', bvid: 'BV1xx411c7XX', cid: '1', title: '测试视频', description: '简介', owner: 'UP' } },
    async subtitles() { return { available: true, text: '真实字幕' } },
    async commentThread() { return { root: { rpid: '11', message: '楼主问题', mid: '8', name: '主人' }, replies: [] } },
    async postComment(input) { sent.push(input); return { rpid_str: '99' } },
    async getCredentials() { return { sessdata: 's', biliJct: 'c', deviceId: 'fixed' } },
  }
  const config = {
    ownerUid: '8', autoReplyOwner: true, autoReplyOthers: true, maxCommentChars: 500,
    dailyDiscussionLimit: 10, writeCooldownSeconds: 0, persona: '简洁回答', provider: 'mock', model: 'mock',
  }
  const writeGate = new WriteGate({ client, store, getConfig: () => config })
  const service = new InteractionService({
    ctx: textModel(reply), client, store, writeGate, getConfig: () => config,
    getAccount: async () => ({ mid: '9', name: '大肥鱼' }),
  })
  return { dir, store, sent, service }
}

test('主人 @ 生成回答并发送到正确楼层，重复事件不重复写', async () => {
  const { dir, store, sent, service } = await fixture()
  const event = {
    id: 'at:1', kind: 'at', mid: '8', name: '主人', message: '这个怎么理解？',
    aid: '100', bvid: 'BV1xx411c7XX', rpid: '22', root: '11', parent: '22', businessId: 1,
  }
  const first = await service.handleCommentEvent(event, { mid: '9', name: '大肥鱼' })
  const second = await service.handleCommentEvent(event, { mid: '9', name: '大肥鱼' })
  assert.equal(first.ok, true)
  assert.equal(second.already, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].root, '11')
  assert.equal(sent[0].parent, '22')
  assert.equal(store.snapshot().daily.ownerReplies, 1)
  assert.equal(store.snapshot().seenEvents['at:1'].status, 'duplicate')
  await fs.rm(dir, { recursive: true, force: true })
})

test('主人私信暂停与恢复有真实回执', async () => {
  const { dir, store, service } = await fixture()
  const replies = []
  service.sendDm = async (_target, text) => { replies.push(text); return [] }
  const base = { kind: 'dm', talkerId: '8', mid: '8', withdrawn: false }
  await service.handlePrivateMessage({ ...base, id: 'dm:8:1', message: '暂停互动' }, { mid: '9', name: '大肥鱼' })
  assert.equal(store.snapshot().paused, true)
  await store.update(state => { state.writeFailures = { count: 5, lastCode: 'BILI_137014', lastAt: Date.now(), notified: true }; state.pausedReason = 'write-failures' })
  await service.handlePrivateMessage({ ...base, id: 'dm:8:2', message: '恢复互动' }, { mid: '9', name: '大肥鱼' })
  assert.equal(store.snapshot().paused, false)
  assert.equal(store.snapshot().writeFailures.count, 0)
  assert.equal(store.snapshot().pausedReason, '')
  assert.equal(replies.length, 2)
  assert.match(replies[0], /已暂停/)
  assert.match(replies[1], /已恢复/)
  await fs.rm(dir, { recursive: true, force: true })
})

function rawAt(id, sourceId, content, { subjectId = 100, rootId = 0 } = {}) {
  return {
    id, at_time: 9, user: { mid: 8, nickname: '主人' },
    item: {
      type: 'reply', business: '评论', business_id: 1, subject_id: subjectId,
      root_id: rootId, target_id: 0, source_id: sourceId, source_content: content,
      uri: 'https://www.bilibili.com/video/BV1xx411c7XX',
    },
  }
}

test('@ 通知每轮拉最新页：基线不回复，新事件只处理一次', async () => {
  const { dir, store, sent, service } = await fixture()
  const account = { mid: '9', name: '大肥鱼' }
  const baseline = {
    items: [rawAt('101', 22, '@大肥鱼 这个怎么理解？')],
    cursor: { id: '9', time: 9, isEnd: true },
  }
  service.client.request = async () => baseline
  assert.equal(await service.processCommentFeed('at', account), 0)
  assert.equal(store.snapshot().seenEvents['at:101'].status, 'baseline')
  assert.equal(store.snapshot().lastPoll.baselines.at, true)
  assert.equal(sent.length, 0)

  assert.equal(await service.processCommentFeed('at', account), 0)
  assert.equal(sent.length, 0)

  const fresh = {
    items: [rawAt('102', 23, '@大肥鱼 再问一句'), rawAt('101', 22, '@大肥鱼 这个怎么理解？')],
    cursor: { id: '9', time: 9, isEnd: true },
  }
  service.client.request = async () => fresh
  assert.equal(await service.processCommentFeed('at', account), 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].parent, '23')
  assert.equal(store.snapshot().seenEvents['at:102'].status, 'sent')
  await fs.rm(dir, { recursive: true, force: true })
})

test('基线标志与历史事件不同步时重走基线，不回放旧 @', async () => {
  const { dir, store, sent, service } = await fixture()
  const account = { mid: '9', name: '大肥鱼' }
  await store.update(state => { state.lastPoll.baselines = { at: true, reply: true } })
  service.client.request = async () => ({
    items: [rawAt('201', 31, '@大肥鱼 旧问题')],
    cursor: { id: '9', time: 9, isEnd: true },
  })
  assert.equal(await service.processCommentFeed('at', account), 0)
  assert.equal(sent.length, 0)
  assert.equal(store.snapshot().seenEvents['at:201'].status, 'baseline')
  await fs.rm(dir, { recursive: true, force: true })
})

test('通知条目解析率为零时告警，且当天只报一次', async () => {
  const { dir, store, service } = await fixture()
  const dms = []
  service.sendDm = async (_target, text) => { dms.push(text); return [] }
  const broken = {
    items: [{ id: '1', user: { mid: 8, nickname: '主人' }, at_time: 9, item: { type: 'reply' } }],
    cursor: { id: '9', time: 9, is_end: true },
  }
  service.client.request = async () => broken
  await service.processCommentFeed('at', { mid: '9', name: '大肥鱼' })
  assert.equal(dms.length, 1)
  assert.match(dms[0], /1 条/)
  assert.equal(store.snapshot().lastPoll.parseWarnDay.length, 10)
  await service.processCommentFeed('at', { mid: '9', name: '大肥鱼' })
  assert.equal(dms.length, 1)
  await fs.rm(dir, { recursive: true, force: true })
})

test('首页还有更老分页且有未见事件时继续翻页合并', async () => {
  const { dir, store, sent, service } = await fixture()
  await store.update(state => {
    state.lastPoll.baselines = { at: true, reply: true }
    state.seenEvents['at:old'] = { at: 1, status: 'baseline' }
  })
  const pages = [
    { items: [rawAt('301', 41, '@大肥鱼 新问题')], cursor: { id: 'p1', time: 1, is_end: false } },
    { items: [rawAt('302', 42, '@大肥鱼 更早的问题')], cursor: { id: 'p2', time: 2, is_end: true } },
  ]
  let call = 0
  service.client.request = async () => pages[call++ % pages.length]
  const handled = await service.processCommentFeed('at', { mid: '9', name: '大肥鱼' })
  assert.equal(handled, 1)
  assert.equal(sent.length, 1)
  assert.equal(call, 2)
  assert.equal(await service.processCommentFeed('at', { mid: '9', name: '大肥鱼' }), 1)
  assert.equal(sent.length, 2)
  await fs.rm(dir, { recursive: true, force: true })
})

test('主人问 @ 时把真实通知内容喂给私信模型', async () => {
  const { dir, service } = await fixture()
  service.client.request = async () => ({
    items: [rawAt('401', 51, '@大肥鱼 这条你看了吗')],
    cursor: { id: '9', time: 9, is_end: true },
  })
  const context = await service.recentMentionContext()
  assert.match(context, /rpid 51/)
  assert.match(context, /BV1xx411c7XX/)
  assert.match(context, /这条你看了吗/)
  await fs.rm(dir, { recursive: true, force: true })
})

test('每轮最多处理一条 @，其余留到下一轮', async () => {
  const { dir, store, sent, service } = await fixture()
  await store.update(state => {
    state.lastPoll.baselines = { at: true, reply: true }
    state.seenEvents['at:old'] = { at: 1, status: 'baseline' }
  })
  service.client.request = async () => ({
    items: [rawAt('601', 61, '@大肥鱼 第一条'), rawAt('602', 62, '@大肥鱼 第二条')],
    cursor: { id: '9', time: 9, is_end: true },
  })
  assert.equal(await service.processCommentFeed('at', { mid: '9', name: '大肥鱼' }), 1)
  assert.equal(sent.length, 1)
  assert.equal(await service.processCommentFeed('at', { mid: '9', name: '大肥鱼' }), 1)
  assert.equal(sent.length, 2)
  await fs.rm(dir, { recursive: true, force: true })
})

test('backfillAtBaseline 打开时历史 baseline 会被补回', async () => {
  const { dir, store, sent, service } = await fixture()
  const base = service.getConfig()
  service.getConfig = () => ({ ...base, backfillAtBaseline: true })
  await store.update(state => {
    state.lastPoll.baselines = { at: true, reply: true }
    state.seenEvents['at:701'] = { at: 1, status: 'baseline' }
  })
  service.client.request = async () => ({
    items: [rawAt('701', 71, '@大肥鱼 旧问题')],
    cursor: { id: '9', time: 9, is_end: true },
  })
  assert.equal(await service.processCommentFeed('at', { mid: '9', name: '大肥鱼' }), 1)
  assert.equal(sent.length, 1)
  assert.equal(store.snapshot().seenEvents['at:701'].status, 'sent')
  await fs.rm(dir, { recursive: true, force: true })
})

test('私信提到 BV 时注入真实视频与字幕上下文', async () => {
  const { dir, service } = await fixture()
  const context = await service.videoContextFor('看看 BV1xx411c7XX 讲了什么')
  assert.match(context, /测试视频/)
  assert.match(context, /真实字幕/)
  await fs.rm(dir, { recursive: true, force: true })
})

test('私信没提视频时不去拉视频上下文', async () => {
  const { dir, service } = await fixture()
  assert.equal(await service.videoContextFor('今天吃了吗'), '')
  await fs.rm(dir, { recursive: true, force: true })
})

test('楼中楼里没 @ 的回复不会因 number/string 混用被判成 other-thread', async () => {
  const { dir, store, sent, service } = await fixture()
  const account = { mid: '9', name: '大肥鱼' }
  await store.update(state => {
    state.sentComments = {
      'comment:rpid:4444': {
        status: 'sent', at: Date.now(), aid: '100', root: '4444',
        result: { rpid_str: '5555' }, video: { bvid: 'BV1xx411c7XX' },
      },
    }
    state.lastPoll.watchBaselines = { 'thread:4444': true }
    state.seenVideos = {}
  })
  // B站 楼中楼接口把 rpid/root/parent 返回成 number
  service.client.commentThread = async () => ({
    root: { rpid: 4444, root: 0, parent: 0, message: '楼主', mid: 8, name: '主人', ctime: 1 },
    replies: [
      { rpid: 5555, root: 4444, parent: 4444, message: '我自己的回复', mid: 9, name: '大肥鱼', ctime: 2 },
      { rpid: 6666, root: 4444, parent: 5555, message: '主人追一句，没 @', mid: 8, name: '主人', ctime: 3 },
    ],
  })
  assert.equal(await service.processWatchlist(account), 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].parent, '6666')
  assert.equal(sent[0].root, '4444')
  assert.equal(store.snapshot().seenEvents['watch:6666'].status, 'sent')
  await fs.rm(dir, { recursive: true, force: true })
})
