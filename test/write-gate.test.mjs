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
