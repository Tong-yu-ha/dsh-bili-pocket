import test from 'node:test'
import assert from 'node:assert/strict'
import { BiliClient } from '../lib/bilibili.mjs'

test('读取 @ 提醒范围并识别所有人开放', async () => {
  const client = new BiliClient({
    getCredentials: async () => ({ sessdata: 's', biliJct: 'c' }),
    fetchImpl: async () => new Response(JSON.stringify({ code: 0, data: { msg_notify: 1, set_at: 0, set_comment: 0, receive_unfollow_msg: 1 } })),
  })
  const settings = await client.notificationSettings()
  assert.deepEqual(settings, { msgNotify: 1, setAt: 0, setComment: 0, receiveUnfollow: 1 })
})
