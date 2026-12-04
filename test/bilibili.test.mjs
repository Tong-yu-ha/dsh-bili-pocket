import test from 'node:test'
import assert from 'node:assert/strict'
import { parseVideoId, normalizeComment, BiliClient, BiliError } from '../lib/bilibili.mjs'

test('识别 BV、av 和短链', () => {
  assert.deepEqual(parseVideoId('https://www.bilibili.com/video/BV1xx411c7XX'), { bvid: 'BV1xx411c7XX' })
  assert.deepEqual(parseVideoId('av12345'), { aid: '12345' })
  assert.deepEqual(parseVideoId('b23.tv/abc123'), { shortUrl: 'https://b23.tv/abc123' })
  assert.throws(() => parseVideoId('随便一段'), error => error instanceof BiliError && error.code === 'INVALID_VIDEO_ID')
})

test('评论保留楼中楼定位字段', () => {
  const comment = normalizeComment({
    rpid_str: '22', oid: 100, root_str: '11', parent_str: '11',
    member: { mid: '8', uname: '观众' }, content: { message: '这里没看懂' }, like: 4,
  })
  assert.equal(comment.rpid, '22')
  assert.equal(comment.root, '11')
  assert.equal(comment.parent, '11')
  assert.equal(comment.message, '这里没看懂')
})

test('发表评论使用 CSRF 和正确 root/parent', async () => {
  let captured
  const client = new BiliClient({
    getCredentials: async () => ({ sessdata: 's', biliJct: 'csrf-token', dedeUserId: '9' }),
    fetchImpl: async (url, options) => {
      captured = { url: String(url), options }
      return new Response(JSON.stringify({ code: 0, data: { rpid_str: '99', success_toast: '发表成功' } }))
    },
  })
  const result = await client.postComment({ aid: '100', root: '11', parent: '22', message: '我的回答' })
  const body = captured.options.body
  assert.equal(body.get('oid'), '100')
  assert.equal(body.get('type'), '1')
  assert.equal(body.get('root'), '11')
  assert.equal(body.get('parent'), '22')
  assert.equal(body.get('csrf'), 'csrf-token')
  assert.equal(result.rpid_str, '99')
  assert.equal(captured.options.headers.Cookie.includes('csrf-token'), true)
})

test('B站业务错误不会被 HTTP 200 掩盖', async () => {
  const client = new BiliClient({
    getCredentials: async () => ({ sessdata: 's', biliJct: 'c' }),
    fetchImpl: async () => new Response(JSON.stringify({ code: -101, message: '账号未登录' })),
  })
  await assert.rejects(() => client.account(), error => error.code === 'BILI_-101')
})

test('未登录写入在发送前失败', async () => {
  let called = false
  const client = new BiliClient({ getCredentials: async () => undefined, fetchImpl: async () => { called = true } })
  await assert.rejects(() => client.postComment({ aid: '1', message: 'x' }), error => error.code === 'CSRF_MISSING')
  assert.equal(called, false)
})
