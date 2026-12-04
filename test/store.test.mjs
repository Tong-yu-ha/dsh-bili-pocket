import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PocketStore, initialState, beijingDay } from '../lib/store.mjs'

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-test-'))
  const store = await new PocketStore(dir).init()
  return { dir, store }
}

test('状态落盘后可重新读取', async () => {
  const { dir, store } = await fixture()
  await store.update(state => { state.paused = true; state.globalInstruction = '简短回答' })
  const reopened = await new PocketStore(dir).init()
  assert.equal(reopened.snapshot().paused, true)
  assert.equal(reopened.snapshot().globalInstruction, '简短回答')
  await fs.rm(dir, { recursive: true, force: true })
})

test('同一事件重复拉取只处理一次', async () => {
  const { dir, store } = await fixture()
  assert.equal(await store.hasEvent('at:1'), false)
  await store.markEvent('at:1', { status: 'sent', rpid: '9' })
  assert.equal(await store.hasEvent('at:1'), true)
  const reopened = await new PocketStore(dir).init()
  assert.equal(reopened.snapshot().seenEvents['at:1'].status, 'sent')
  await fs.rm(dir, { recursive: true, force: true })
})

test('跨天重置每日额度', async () => {
  const { dir, store } = await fixture()
  await store.update(state => { state.daily = { day: '2000-01-01', ownerReplies: 99, discussions: 88, privateCommands: 7 } })
  const daily = store.snapshot().daily
  assert.equal(daily.day, beijingDay())
  assert.equal(daily.ownerReplies, 0)
  assert.equal(daily.discussions, 0)
  await fs.rm(dir, { recursive: true, force: true })
})

test('互动日志不序列化凭据字段', async () => {
  const { dir, store } = await fixture()
  await store.appendJournal({ kind: 'test', message: 'ok', cookie: 'secret', credentials: { sessdata: 'secret' } })
  const text = await fs.readFile(path.join(dir, 'interactions.jsonl'), 'utf8')
  assert.equal(text.includes('secret'), false)
  assert.equal(text.includes('message'), true)
  await fs.rm(dir, { recursive: true, force: true })
})
