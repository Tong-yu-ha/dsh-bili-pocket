import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

test('热重载后读取 DSH 已保存配置，停用后拒绝后续操作', { timeout: 15000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-config-'))
  const tools = new Map()
  const cleanups = []
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    tools: { register(definition) { tools.set(definition.name, definition); return () => {} } },
    webServer: { register() { return () => {} } },
    settings: {
      describe() { return [{ ns: 'bili-pocket', revision: 1, value: { ownerUid: '123456', perRoundDiscussionLimit: 1, searchVideoLimit: 3 } }] },
      async update() {},
    },
    llm: { listProviders() { return [] } },
    credentials: { async readRecord() { return undefined } },
    effect(fn) { const result = fn(); if (typeof result === 'function') cleanups.push(result); return result },
    get() { return undefined },
  }
  apply(ctx, { enabled: false, dataDir: dir, autoRun: false })
  const status = await tools.get('bili_pocket_status').execute({}, {})
  assert.equal(status.config.ownerUid, '123456')
  assert.equal(status.config.perRoundDiscussionLimit, 1)
  assert.equal(status.config.searchVideoLimit, 3)
  for (const cleanup of cleanups.reverse()) await cleanup()
  await assert.rejects(() => tools.get('bili_pocket_status').execute({}, {}), error => error.code === 'PLUGIN_INACTIVE')
  await fs.rm(dir, { recursive: true, force: true })
})
