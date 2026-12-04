import test from 'node:test'
import assert from 'node:assert/strict'
import { generateDiscussionPlan } from '../lib/discussion.mjs'

test('模型第一次输出无效时进行一次针对性格式重试', async () => {
  let calls = 0
  const ctx = {
    llm: { async *stream() {
      calls += 1
      yield { type: 'text-delta', index: 0, text: calls === 1 ? '不是 JSON' : '{"action":"reply","rpid":"22","message":"这次回答有效"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } },
    get() { return undefined },
  }
  const config = { provider: 'mock', model: 'mock', allowTopLevel: true, maxCommentChars: 500, persona: '简洁' }
  const plan = await generateDiscussionPlan(ctx, config, {
    config,
    video: { title: '视频', bvid: 'BV1xx411c7XX', owner: 'UP', description: '简介' },
    subtitle: { available: false },
    comments: [{ rpid: '22', root: '0', parent: '0', mid: '8', name: '观众', message: '这个怎么理解？' }],
    state: { globalInstruction: '' },
  })
  assert.equal(calls, 2)
  assert.equal(plan.message, '这次回答有效')
  assert.equal(plan.root, '22')
})
