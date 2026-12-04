import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { generateText } from '../lib/model.mjs'
import { PocketStore } from '../lib/store.mjs'
import { InteractionService } from '../lib/interactions.mjs'

test('简单互动选择模型支持的最低推理档', async () => {
  let request
  const ctx = {
    llm: {
      async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'low' }, { id: 'max' }] } } },
      async *stream(input) {
        request = input
        yield { type: 'text-delta', index: 0, text: '回答' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    get() { return undefined },
  }
  await generateText(ctx, { provider: 'mock', model: 'mock', reasoningEffort: '' }, '测试', { lightweight: true })
  assert.equal(request.reasoningEffort, 'low')
})

async function privateFixture(stream) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-reliability-'))
  const store = await new PocketStore(dir).init()
  const config = { ownerUid: '8', persona: '简洁', provider: 'mock', model: 'mock', reasoningEffort: '' }
  const service = new InteractionService({
    ctx: { llm: { stream }, get() { return undefined } }, client: {}, store, writeGate: null,
    getConfig: () => config, getAccount: async () => ({ mid: '9' }),
  })
  return { dir, store, service }
}

test('私信空正文自动重试一次', async () => {
  let calls = 0
  const { dir, service } = await privateFixture(async function* () {
    calls += 1
    if (calls === 2) yield { type: 'text-delta', index: 0, text: '第二次回答成功' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const replies = []
  service.sendDm = async (_uid, text) => { replies.push(text) }
  await service.handlePrivateMessage({ id: 'dm:1', talkerId: '8', mid: '8', message: '随便聊聊', withdrawn: false }, { mid: '9' })
  assert.equal(calls, 2)
  assert.deepEqual(replies, ['第二次回答成功'])
  await fs.rm(dir, { recursive: true, force: true })
})

test('连续空正文时主人仍收到保底回应', async () => {
  let calls = 0
  const { dir, store, service } = await privateFixture(async function* () {
    calls += 1
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const replies = []
  service.sendDm = async (_uid, text) => { replies.push(text) }
  await service.handlePrivateMessage({ id: 'dm:2', talkerId: '8', mid: '8', message: '随便聊聊', withdrawn: false }, { mid: '9' })
  assert.equal(calls, 2)
  assert.equal(replies.length, 1)
  assert.match(replies[0], /我在/)
  assert.equal(store.snapshot().seenEvents['dm:2'].status, 'fallback-sent')
  await fs.rm(dir, { recursive: true, force: true })
})
