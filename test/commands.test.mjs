import test from 'node:test'
import assert from 'node:assert/strict'
import { parseOwnerCommand } from '../lib/commands.mjs'
import { splitPrivateText } from '../lib/interactions.mjs'
import { worthDiscussion } from '../lib/filters.mjs'

test('识别主人私信命令', () => {
  assert.equal(parseOwnerCommand('暂停互动').type, 'pause')
  assert.equal(parseOwnerCommand('恢复互动').type, 'resume')
  assert.equal(parseOwnerCommand('状态').type, 'status')
  assert.deepEqual(parseOwnerCommand('刷一轮 人工智能'), { type: 'run', argument: '人工智能' })
  assert.equal(parseOwnerCommand('补充指令：以后短一点').type, 'instruction')
  assert.equal(parseOwnerCommand('今晚吃什么').type, 'chat')
})

test('私信分包不超过字节上限', () => {
  const parts = splitPrivateText('鱼'.repeat(1200), 1800)
  assert.ok(parts.length > 1)
  for (const part of parts) assert.ok(Buffer.byteLength(part, 'utf8') <= 1800)
  assert.equal(parts.join(''), '鱼'.repeat(1200))
})

test('讨论过滤水评但保留具体问题', () => {
  assert.equal(worthDiscussion('哈哈哈'), false)
  assert.equal(worthDiscussion('666'), false)
  assert.equal(worthDiscussion('这个配置在 Windows 下为什么会失效？'), true)
  assert.equal(worthDiscussion('我不同意这个实现，因为并发时会出现重复写入'), true)
})
