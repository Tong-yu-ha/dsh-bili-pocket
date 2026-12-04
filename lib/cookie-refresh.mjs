import crypto from 'node:crypto'
import { BiliError, getSetCookie, parseCredential } from './bilibili.mjs'

// Bilibili API-collect 文档公布的 Web Cookie 刷新公钥。
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDLgd2OAkcGVtoE3ThUREbio0Eg
Uc/prcajMKXvkCKFCWhJYJcLkcM2DKKcSeFpD/j6Boy538YXnR6VhcuUJOhH2x71
nzPjfdTcqMz7djHum0qSZA0AyCBDABUqCrfNgCiJ00Ra7GmRj+YCK1NJEuewlb40
JNrRuoEUXpabUzGB8QIDAQAB
-----END PUBLIC KEY-----`

export function correspondPath(timestamp) {
  return crypto.publicEncrypt({
    key: PUBLIC_KEY,
    padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: 'sha256',
  }, Buffer.from(`refresh_${timestamp}`)).toString('hex')
}

export function extractRefreshCsrf(html) {
  const match = String(html || '').match(/<div\s+id=["']1-name["'][^>]*>([^<]+)<\/div>/i)
  if (!match?.[1]?.trim()) throw new BiliError('correspond 页面没有 refresh_csrf', 'REFRESH_CSRF_MISSING')
  return match[1].trim()
}

function assertCode(json, allowed = [0]) {
  if (!allowed.includes(json.code)) {
    throw new BiliError(json.message || json.msg || `B站错误码 ${json.code}`, `BILI_${json.code}`, { apiCode: json.code })
  }
}

async function confirmOldToken(client, oldToken) {
  const credential = await client.getCredentials()
  const { json } = await client.rawRequest(new URL('https://passport.bilibili.com/x/passport-login/web/confirm/refresh'), {
    method: 'POST', requireAuth: true,
    form: { csrf: credential.biliJct, refresh_token: oldToken },
  })
  assertCode(json)
}

export async function refreshBiliCookie(client, saveCredentials) {
  const credential = await client.getCredentials()
  if (!credential?.sessdata || !credential?.biliJct) return { ok: false, reason: 'not-logged-in' }
  if (credential.pendingConfirmToken) {
    await confirmOldToken(client, credential.pendingConfirmToken)
    await saveCredentials({ pendingConfirmToken: '' })
  }
  if (!credential.refreshToken) return { ok: true, refreshed: false, reason: 'missing-refresh-token' }

  const info = await client.request('https://passport.bilibili.com/x/passport-login/web/cookie/info', {
    requireAuth: true, query: { csrf: credential.biliJct },
  })
  if (!info.refresh) {
    await saveCredentials({ refreshCheckedAt: Date.now() })
    return { ok: true, refreshed: false }
  }

  const path = correspondPath(info.timestamp)
  const html = await client.requestText(`https://www.bilibili.com/correspond/1/${path}`)
  const refreshCsrf = extractRefreshCsrf(html)
  const oldToken = credential.refreshToken
  const { json, response } = await client.rawRequest(new URL('https://passport.bilibili.com/x/passport-login/web/cookie/refresh'), {
    method: 'POST', requireAuth: true,
    form: { csrf: credential.biliJct, refresh_csrf: refreshCsrf, source: 'main_web', refresh_token: oldToken },
  })
  assertCode(json)
  const values = {}
  for (const line of getSetCookie(response.headers)) {
    const pair = line.split(';', 1)[0]
    const index = pair.indexOf('=')
    if (index > 0) values[pair.slice(0, index)] = pair.slice(index + 1)
  }
  const updated = parseCredential(values)
  const nextToken = json.data?.refresh_token
  if (!updated.sessdata || !updated.biliJct || !nextToken) {
    throw new BiliError('Cookie 刷新响应缺少新凭据或 refresh_token', 'REFRESH_INCOMPLETE')
  }
  await saveCredentials({
    ...updated,
    refreshToken: nextToken,
    acTimeValue: nextToken,
    refreshedAt: Date.now(),
    pendingConfirmToken: oldToken,
  })

  try {
    await confirmOldToken(client, oldToken)
    await saveCredentials({ pendingConfirmToken: '', refreshCheckedAt: Date.now() })
    return { ok: true, refreshed: true, confirmed: true }
  } catch (error) {
    return { ok: false, refreshed: true, confirmed: false, confirmPending: true, error: error.message, code: error.code }
  }
}
