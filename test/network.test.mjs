import test from 'node:test'
import assert from 'node:assert/strict'
import { BiliClient } from '../lib/bilibili.mjs'

test('读取网络错误最多重试三次并保留错误码', async () => {
  let calls = 0
  const client = new BiliClient({ fetchImpl: async () => {
    calls += 1
    if (calls < 3) throw Object.assign(new Error('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })
    return new Response(JSON.stringify({ code: 0, data: { ok: true } }))
  } })
  const data = await client.request('https://api.bilibili.com/x/web-interface/nav')
  assert.equal(data.ok, true)
  assert.equal(calls, 3)
})

test('写入网络错误不自动重发', async () => {
  let calls = 0
  const client = new BiliClient({
    getCredentials: async () => ({ sessdata: 's', biliJct: 'c' }),
    fetchImpl: async () => { calls += 1; throw Object.assign(new Error('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }) },
  })
  await assert.rejects(
    () => client.postComment({ aid: '1', message: '测试' }),
    error => error.code === 'NETWORK_ERROR' && error.details.causeCode === 'UND_ERR_CONNECT_TIMEOUT',
  )
  assert.equal(calls, 1)
})
