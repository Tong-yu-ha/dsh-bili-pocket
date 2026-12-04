import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

test('Host 模拟激活并执行状态工具', { timeout: 15000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-pocket-host-'))
  const tools = new Map()
  const routes = []
  const cleanups = []
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    webServer: { register(route) { routes.push(route); return () => {} } },
    settings: { describe() { return [] }, async update() {} },
    llm: { listProviders() { return [] } },
    credentials: {
      async readRecord() { return undefined },
      async modifyRecord(_key, mutate) { return mutate(undefined) },
      async deleteRecord() {},
    },
    effect(fn) { const result = fn(); if (typeof result === 'function') cleanups.push(result); return result },
    get() { return undefined },
  }
  apply(ctx, { enabled: false, dataDir: dir, autoRun: false })
  assert.ok(tools.has('bili_pocket_status'))
  assert.ok(tools.has('bili_pocket_poll'))
  assert.ok(tools.has('bili_pocket_run'))
  assert.equal(routes[0].path, '/api/bili-pocket')
  const result = await tools.get('bili_pocket_status').execute({}, {})
  assert.equal(result.ok, true)
  assert.equal(result.config.enabled, false)
  assert.equal(result.dataDir, dir)
  for (const cleanup of cleanups.reverse()) await cleanup()
  await fs.rm(dir, { recursive: true, force: true })
})
