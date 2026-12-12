import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PocketStore } from '../lib/store.mjs'
import { WriteGate } from '../lib/write-gate.mjs'

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-gate-'))
  const store = await new PocketStore(dir).init()
  const config = { ...{ maxCommentChars: 500, dailyDiscussionLimit: 2, writeCooldownSeconds: 0 } }
  const client = { postComment: async ({ message }) => ({ rpid_str: '99', reply: { content: { message } } }) }
  const gate = new WriteGate({ client, store, getConfig: () => config })
  return { dir, store, gate }
}

test('同一评论事件重复执行不重复发送', async () => {
  const { dir, store, gate } = await fixture()
  const input = { key: 'at:1', kind: 'owner', aid: '100', root: '1', parent: '2', message: '回答' }
  const first = await gate.sendComment(input)
  const second = await gate.sendComment(input)
  assert.equal(first.ok, true)
  assert.equal(second.already, true)
  assert.equal(store.snapshot().daily.ownerReplies, 1)
  await fs.rm(dir, { recursive: true, force: true })
})

test('暂停时不产生新的评论写入', async () => {
  const { dir, store, gate } = await fixture()
  await store.update(state => { state.paused = true })
  const result = await gate.sendComment({ key: 'at:2', kind: 'owner', aid: '1', message: '回答' })
  assert.equal(result.blocked, true)
  assert.equal(store.snapshot().sentComments['at:2'], undefined)
  await fs.rm(dir, { recursive: true, force: true })
})

test('缺少 rpid 标为待核实并阻止自动重发', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-gate-'))
  const store = await new PocketStore(dir).init()
  const gate = new WriteGate({ client: { postComment: async () => ({}) }, store, getConfig: () => ({ maxCommentChars: 500 }) })
  const input = { key: 'at:x', kind: 'owner', aid: '1', message: '回答' }
  const first = await gate.sendComment(input)
  const second = await gate.sendComment(input)
  assert.equal(first.unknown, true)
  assert.equal(second.unknown, true)
  assert.equal(store.snapshot().daily.ownerReplies, 0)
  await fs.rm(dir, { recursive: true, force: true })
})

test('连续写入失败达阈值自动暂停并只通知一次', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-gate-'))
  const store = await new PocketStore(dir).init()
  const notified = []
  const gate = new WriteGate({
    client: { postComment: async () => { throw Object.assign(new Error('账号禁言中'), { code: 'BILI_137014' }) } },
    store, getConfig: () => ({ maxCommentChars: 500 }),
    notifyOwner: async text => { notified.push(text) },
  })
  for (let i = 0; i < 3; i++) {
    await gate.sendComment({ key: `at:f${i}`, kind: 'owner', aid: '1', message: '回答' })
  }
  assert.equal(store.snapshot().paused, true)
  assert.equal(store.snapshot().pausedReason, 'write-failures')
  assert.equal(notified.length, 1)
  assert.match(notified[0], /禁言/)
  await gate.sendComment({ key: 'at:f4', kind: 'owner', aid: '1', message: '回答' })
  assert.equal(notified.length, 1)
  const blocked = await gate.sendComment({ key: 'at:f5', kind: 'owner', aid: '1', message: '回答' })
  assert.equal(blocked.blocked, true)
  assert.match(blocked.error, /恢复互动/)
  await fs.rm(dir, { recursive: true, force: true })
})

test('写入成功后失败计数清零不触发暂停', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-gate-'))
  const store = await new PocketStore(dir).init()
  let fail = true
  const gate = new WriteGate({
    client: { postComment: async () => { if (fail) throw Object.assign(new Error('x'), { code: 'BILI_137014' }); return { rpid_str: '88' } } },
    store, getConfig: () => ({ maxCommentChars: 500 }),
  })
  await gate.sendComment({ key: 'at:c1', kind: 'owner', aid: '1', message: '回答' })
  assert.equal(store.snapshot().writeFailures.count, 1)
  assert.equal(store.snapshot().paused, false)
  fail = false
  await gate.sendComment({ key: 'at:c2', kind: 'owner', aid: '1', message: '回答' })
  assert.equal(store.snapshot().writeFailures.count, 0)
  assert.equal(store.snapshot().paused, false)
  await fs.rm(dir, { recursive: true, force: true })
})
