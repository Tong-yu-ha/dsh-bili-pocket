import test from 'node:test'
import assert from 'node:assert/strict'
import { parseDiscussionPlan } from '../lib/prompts.mjs'

const comments = [{ rpid: '22', root: '11', parent: '11', mid: '8', message: '这里为什么这样做？' }]

test('讨论计划只允许真实候选楼层', () => {
  const plan = parseDiscussionPlan('{"action":"reply","rpid":"22","message":"因为需要保持顺序"}', comments)
  assert.equal(plan.root, '11')
  assert.equal(plan.parent, '22')
  assert.throws(() => parseDiscussionPlan('{"action":"reply","rpid":"999","message":"错"}', comments), /不存在的评论/)
})

test('仅回复模式把新楼计划改成跳过', () => {
  const plan = parseDiscussionPlan('{"action":"new","message":"我的看法"}', [], false)
  assert.equal(plan.action, 'skip')
})

test('空评论正文不进入发送', () => {
  assert.throws(() => parseDiscussionPlan('{"action":"new","message":""}', []), /正文为空/)
})
