import test from 'node:test'
import assert from 'node:assert/strict'
import { notificationPage, privateMessages, sendPrivateMessage } from '../lib/bili-feed.mjs'

test('@ 通知保留视频与楼中楼坐标', async () => {
  const client = { request: async () => ({ items: [{
    id: '1', user: { mid: 8, nickname: '主人' }, business_id: 1, subject_id: 100,
    root_id: 11, source_id: 22, source_content: '@大肥鱼 总结一下', at_time: 99,
  }], cursor: { id: '2', time: 100, is_end: false } }) }
  const page = await notificationPage(client, 'at')
  assert.equal(page.items[0].aid, '100')
  assert.equal(page.items[0].rpid, '22')
  assert.equal(page.items[0].root, '11')
  assert.equal(page.items[0].parent, '22')
  assert.equal(page.items[0].message, '@大肥鱼 总结一下')
})

test('私信按序列升序并解析正文', async () => {
  const client = { request: async () => ({ messages: [
    { sender_uid: 8, receiver_id: 9, msg_type: 1, msg_key: 'k2', msg_seqno: '2', content: '{"content":"第二条"}' },
    { sender_uid: 8, receiver_id: 9, msg_type: 1, msg_key: 'k1', msg_seqno: '1', content: '{"content":"第一条"}' },
  ] }) }
  const messages = await privateMessages(client, '8')
  assert.deepEqual(messages.map(item => item.message), ['第一条', '第二条'])
  assert.equal(messages[0].id, 'dm:8:k1')
})

test('私信发送携带稳定设备 ID 和双 CSRF', async () => {
  let captured
  const client = {
    getCredentials: async () => ({ biliJct: 'csrf' }),
    sign: async () => 'w_sender_uid=9&w_rid=signed',
    request: async (url, options) => { captured = { url, options }; return { msg_key: 'key-1' } },
  }
  const result = await sendPrivateMessage(client, { targetUid: '8', selfUid: '9', deviceId: 'fixed-device', text: '你好' })
  assert.equal(result.msgKey, 'key-1')
  assert.equal(captured.options.form['msg[dev_id]'], 'fixed-device')
  assert.equal(captured.options.form.csrf, 'csrf')
  assert.equal(captured.options.form.csrf_token, 'csrf')
  assert.equal(JSON.parse(captured.options.form['msg[content]']).content, '你好')
})
