import test from 'node:test'
import assert from 'node:assert/strict'
import { correspondPath, extractRefreshCsrf, refreshBiliCookie } from '../lib/cookie-refresh.mjs'

test('CorrespondPath 使用 RSA-OAEP-SHA256 并输出 128 字节十六进制', () => {
  const value = correspondPath(1684466082562)
  assert.match(value, /^[0-9a-f]{256}$/)
})

test('从 correspond HTML 提取 refresh_csrf', () => {
  assert.equal(extractRefreshCsrf('<body><div id="1-name">csrf-value</div></body>'), 'csrf-value')
  assert.throws(() => extractRefreshCsrf('<html></html>'), /refresh_csrf/)
})

test('B站不要求刷新时只记录检查时间', async () => {
  let saved = {}
  const client = {
    async getCredentials() { return { sessdata: 's', biliJct: 'c', refreshToken: 'token' } },
    async request() { return { refresh: false, timestamp: 1 } },
  }
  const result = await refreshBiliCookie(client, async value => { saved = { ...saved, ...value } })
  assert.equal(result.refreshed, false)
  assert.ok(saved.refreshCheckedAt)
})

test('完整刷新保存新 Cookie，再用旧 token 确认', async () => {
  let current = { sessdata: 'old-s', biliJct: 'old-c', refreshToken: 'old-token' }
  let confirmSeen = false
  const client = {
    async getCredentials() { return current },
    async request() { return { refresh: true, timestamp: 12345 } },
    async requestText() { return '<div id="1-name">refresh-csrf</div>' },
    async rawRequest(url, options) {
      const target = String(url)
      if (target.includes('/cookie/refresh')) {
        assert.equal(options.form.refresh_token, 'old-token')
        assert.equal(options.form.refresh_csrf, 'refresh-csrf')
        const headers = new Headers()
        headers.append('set-cookie', 'SESSDATA=new-s; Path=/; HttpOnly')
        headers.append('set-cookie', 'bili_jct=new-c; Path=/; HttpOnly')
        return { json: { code: 0, data: { refresh_token: 'new-token' } }, response: new Response('', { headers }) }
      }
      if (target.includes('/confirm/refresh')) {
        confirmSeen = true
        assert.equal(options.form.csrf, 'new-c')
        assert.equal(options.form.refresh_token, 'old-token')
        return { json: { code: 0 }, response: new Response('') }
      }
      throw new Error('unexpected endpoint')
    },
  }
  const result = await refreshBiliCookie(client, async value => { current = { ...current, ...value } })
  assert.equal(result.ok, true)
  assert.equal(result.confirmed, true)
  assert.equal(confirmSeen, true)
  assert.equal(current.sessdata, 'new-s')
  assert.equal(current.biliJct, 'new-c')
  assert.equal(current.refreshToken, 'new-token')
  assert.equal(current.pendingConfirmToken, '')
})
