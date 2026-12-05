import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadHostDeps, importHostPackage } from './lib/host-deps.mjs'
import { createConfig, normalizeConfig, DEFAULTS } from './lib/config.mjs'
import { PocketStore, defaultDataDir, beijingDay } from './lib/store.mjs'
import { BiliClient } from './lib/bilibili.mjs'
import { WriteGate } from './lib/write-gate.mjs'
import { InteractionService } from './lib/interactions.mjs'
import { DiscussionRunner } from './lib/discussion.mjs'
import { listModelRoutes } from './lib/model.mjs'
import { commentsLatest, subtitlesWbi } from './lib/bili-feed.mjs'
import { refreshBiliCookie } from './lib/cookie-refresh.mjs'

const hostDeps = await loadHostDeps()

export const name = 'bili-pocket'
export const inject = ['webServer', 'tools', 'settings', 'llm', 'credentials']
export const Config = hostDeps.z ? createConfig(hostDeps.z) : undefined

const ACCOUNT_KEY = 'bili-pocket/bilibili'
const jsonOutput = {
  schema: { type: 'object', properties: {}, additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let text = ''
    req.on('data', chunk => {
      text += chunk
      if (text.length > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
      }
    })
    req.on('end', () => {
      try { resolve(JSON.parse(text || '{}')) } catch { resolve({}) }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

export function apply(ctx, rawConfig) {
  let disposed = false
  let localOverrides = {}
  const getConfig = () => {
    if (disposed) {
      const error = new Error('插件已停用，忽略后续写入')
      error.code = 'PLUGIN_INACTIVE'
      throw error
    }
    let saved = {}
    try { saved = ctx.settings.describe().find(item => item.ns === 'bili-pocket')?.value || {} } catch {}
    return normalizeConfig({ ...rawConfig, ...saved, ...localOverrides })
  }
  let store
  let client
  let interactions
  let runner
  let writeGate
  let accountCache = { at: 0, value: null }
  let cookieRefreshPromise
  let autoTimer
  let interactionStarted = false

  const log = (message, level = 'info') => {
    try { ctx.logger?.[level]?.(`[bili-pocket] ${message}`) } catch {}
  }

  async function getCredentials() {
    const record = await ctx.credentials.readRecord(ACCOUNT_KEY)
    return record?.kind === 'grant' ? record.payload : undefined
  }

  async function saveCredentials(payload) {
    await ctx.credentials.modifyRecord(ACCOUNT_KEY, async current => ({
      kind: 'grant',
      payload: {
        ...(current?.kind === 'grant' ? current.payload : {}),
        ...payload,
        deviceId: current?.kind === 'grant' && current.payload.deviceId ? current.payload.deviceId : crypto.randomUUID(),
      },
    }))
    accountCache = { at: 0, value: null }
  }

  async function ensureCookieFresh() {
    if (!store || !(await getCredentials())) return
    const day = beijingDay()
    if (store.snapshot().cookieRefreshDay === day) return
    if (cookieRefreshPromise) return cookieRefreshPromise
    cookieRefreshPromise = (async () => {
      try {
        const result = await refreshBiliCookie(client, saveCredentials)
        if (result.ok) await store.update(state => { state.cookieRefreshDay = day })
        if (result.refreshed) log(`Cookie 已刷新，确认状态：${result.confirmed ? '已确认' : '待确认'}`)
        if (!result.ok) log(`Cookie 检查未完成：${result.error || result.reason || '未知原因'}`, 'warn')
      } catch (error) {
        log(`Cookie 检查失败，继续使用现有登录态：${error.message}`, 'warn')
      } finally { cookieRefreshPromise = undefined }
    })()
    return cookieRefreshPromise
  }

  async function getAccount(force = false) {
    if (!force && accountCache.value && Date.now() - accountCache.at < 5 * 60_000) return accountCache.value
    await ensureCookieFresh()
    const value = await client.account()
    try { value.notification = await client.notificationSettings() } catch {}
    accountCache = { at: Date.now(), value }
    return value
  }

  async function startInteractions() {
    if (disposed) return
    if (!store || !interactions) await ready
    if (interactionStarted || !(await getCredentials())) return
    interactionStarted = true
    interactions.start()
  }

  const ready = (async () => {
    const dataDir = getConfig().dataDir || defaultDataDir()
    store = await new PocketStore(dataDir).init()
    client = new BiliClient({ getCredentials })
    writeGate = new WriteGate({ client, store, getConfig })
    interactions = new InteractionService({ ctx, client, store, writeGate, getConfig, getAccount })
    runner = new DiscussionRunner({
      ctx, client, store, writeGate, getConfig, getAccount,
      onComplete: result => interactions.notifyOwner(result),
    })
    interactions.commandActions = { startRound: keyword => runner.startRound(keyword) }
    autoTimer = setInterval(() => {
      void (async () => {
        const config = getConfig()
        if (!config.autoRun || store.snapshot().paused || runner.running) return
        const last = Number(store.snapshot().lastAutoRunAt || 0)
        if (Date.now() - last < config.autoRunMinutes * 60_000) return
        await store.update(state => { state.lastAutoRunAt = Date.now() })
        runner.startRound()
      })().catch(error => log(error.message, 'warn'))
    }, 60_000)
    autoTimer.unref?.()
    await startInteractions()
  })()

  ready.catch(error => log(`初始化失败：${error.message}`, 'error'))
  ctx.effect(() => () => {
    disposed = true
    interactions?.stop()
    clearInterval(autoTimer)
  }, 'bili-pocket: lifecycle')

  function tool(spec) {
    return ctx.tools.register(hostDeps.defineTool({
      ...spec,
      output: jsonOutput,
      async execute(args, exec) {
        await ready
        return JSON.parse(JSON.stringify(await spec.execute(args, exec)))
      },
    }))
  }

  tool({
    name: 'bili_pocket_status',
    description: '查看口袋鱼塘的 B站登录、主人绑定、评论互动、私信控制、今日额度和最近运行状态。',
    parameters: {},
    async execute() { return status() },
  })

  tool({
    name: 'bili_pocket_search',
    description: '搜索 B站视频，返回真实标题、BV、UP 和链接。',
    parameters: { keyword: { type: 'string', required: true, description: '搜索关键词' } },
    async execute(args) { return { ok: true, items: await client.searchVideos(String(args.keyword || '').trim()) } },
  })

  tool({
    name: 'bili_pocket_read',
    description: '读取一个 B站视频的元数据、字幕和最新评论。支持 BV、av、b23.tv。',
    parameters: { video: { type: 'string', required: true, description: 'BV、av、b23.tv 或视频链接' } },
    async execute(args) {
      const video = await client.video(String(args.video || ''))
      let subtitle
      try { subtitle = await subtitlesWbi(client, video) } catch (error) { subtitle = { available: false, error: error.message, text: '' } }
      let comments = []
      try { comments = (await commentsLatest(client, video.aid)).comments } catch { comments = await client.comments(video.aid) }
      return { ok: true, video, subtitle, comments }
    },
  })

  tool({
    name: 'bili_pocket_poll',
    description: '立即检查 B站 @、评论回复和主人私信，并按设置处理。首次启动只建立基线。',
    parameters: {},
    async execute() { return { ok: true, result: await interactions.pollOnce() } },
  })

  tool({
    name: 'bili_pocket_run',
    description: '刷一轮 B站：读取视频和评论，按设置参与讨论并写日报。wait=true 等待本轮完成，否则后台运行并私信主人。',
    parameters: {
      keyword: { type: 'string', description: '可选搜索关键词' },
      wait: { type: 'boolean', description: '是否等待完成' },
    },
    async execute(args) {
      if (args.wait) return await runner.runRound(String(args.keyword || '').trim())
      return { ok: true, ...runner.startRound(String(args.keyword || '').trim()) }
    },
  })

  tool({
    name: 'bili_pocket_reply',
    description: '在主 Session 明确要求时，向指定 B站视频发送评论或回复。rpid 为空发新评论；回复时传目标 rpid 和已知 root。',
    parameters: {
      video: { type: 'string', required: true, description: 'BV 或视频链接' },
      text: { type: 'string', required: true, description: '最终发送正文' },
      rpid: { type: 'string', description: '目标评论 rpid' },
      root: { type: 'string', description: '楼中楼根 rpid；回复一级评论时等于 rpid' },
    },
    async execute(args) {
      const video = await client.video(String(args.video || ''))
      const rpid = String(args.rpid || '')
      const root = rpid ? String(args.root || rpid) : '0'
      const key = `manual:${video.bvid}:${rpid}:${crypto.createHash('sha256').update(String(args.text || '')).digest('hex').slice(0, 16)}`
      return writeGate.sendComment({ key, kind: 'manual', aid: video.aid, message: String(args.text || ''), root, parent: rpid || '0', video })
    },
  })

  tool({
    name: 'bili_pocket_control',
    description: '暂停或恢复口袋鱼塘的评论区写入。私信遥控不受影响。',
    parameters: { action: { type: 'string', required: true, description: 'pause 或 resume' } },
    async execute(args) {
      const action = String(args.action || '')
      if (!['pause', 'resume'].includes(action)) return { ok: false, error: 'action 只能是 pause 或 resume' }
      await store.update(state => { state.paused = action === 'pause'; if (action === 'resume') state.riskUntil = 0 })
      return { ok: true, paused: store.snapshot().paused }
    },
  })

  tool({
    name: 'bili_pocket_private',
    description: '给已绑定的主人 UID 发送 B站私信，只用于口袋鱼塘通知与回复。',
    parameters: { text: { type: 'string', required: true, description: '私信正文' } },
    async execute(args) {
      const ownerUid = getConfig().ownerUid
      if (!ownerUid) return { ok: false, error: '尚未绑定主人 UID' }
      return { ok: true, result: await interactions.sendDm(ownerUid, String(args.text || '')) }
    },
  })

  async function status() {
    await ready
    let account = null
    let accountError = ''
    try { account = await getAccount() } catch (error) { accountError = error.message }
    return {
      ok: true,
      account, accountError,
      config: getConfig(),
      state: store.snapshot(),
      running: runner.running,
      dataDir: store.dataDir,
      interactionStarted,
      hostDeps: hostDeps.notes,
    }
  }

  async function saveConfig(patch) {
    const clean = {}
    for (const key of Object.keys(DEFAULTS)) if (key in patch) clean[key] = patch[key]
    const next = normalizeConfig({ ...getConfig(), ...clean })
    const row = ctx.settings.describe().find(item => item.ns === 'bili-pocket')
    if (!row) throw new Error('没有找到 bili-pocket 设置表单')
    await ctx.settings.update('bili-pocket', clean, row.revision)
    localOverrides = { ...localOverrides, ...clean }
    Object.assign(rawConfig, clean)
    return next
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1')
    await ready
    if (req.method === 'GET' && url.pathname === '/api/bili-pocket/status') return sendJson(res, 200, await status())
    if (req.method === 'GET' && url.pathname === '/api/bili-pocket/journal') {
      return sendJson(res, 200, { ok: true, items: await store.readJournal(Math.min(200, Number(url.searchParams.get('limit')) || 80)) })
    }
    if (req.method === 'GET' && url.pathname === '/api/bili-pocket/models') {
      return sendJson(res, 200, { ok: true, routes: await listModelRoutes(ctx) })
    }
    if (req.method === 'GET' && url.pathname === '/api/bili-pocket/report') {
      const day = String(url.searchParams.get('day') || beijingDay()).replace(/[^0-9-]/g, '')
      let text = ''
      try { text = await fs.readFile(path.join(store.dataDir, 'reports', `${day}.md`), 'utf8') } catch {}
      return sendJson(res, 200, { ok: true, day, text })
    }
    if (req.method === 'POST' && url.pathname === '/api/bili-pocket/config') {
      const body = await readBody(req)
      return sendJson(res, 200, { ok: true, config: await saveConfig(body) })
    }
    if (req.method === 'POST' && url.pathname === '/api/bili-pocket/control') {
      const body = await readBody(req)
      await store.update(state => { state.paused = Boolean(body.paused); if (!body.paused) state.riskUntil = 0 })
      return sendJson(res, 200, { ok: true, paused: store.snapshot().paused })
    }
    if (req.method === 'POST' && url.pathname === '/api/bili-pocket/run') {
      const body = await readBody(req)
      return sendJson(res, 200, { ok: true, ...runner.startRound(String(body.keyword || '').trim()) })
    }
    if (req.method === 'POST' && url.pathname === '/api/bili-pocket/poll') {
      return sendJson(res, 200, { ok: true, result: await interactions.pollOnce() })
    }
    if (req.method === 'POST' && url.pathname === '/api/bili-pocket/login/start') {
      const login = await client.createQrLogin()
      let qr = ''
      try { qr = await (await importHostPackage('qrcode')).toDataURL(login.url, { width: 320, margin: 1 }) } catch (error) { log(`二维码绘制失败：${error.message}`, 'warn') }
      return sendJson(res, 200, { ok: true, ...login, qr })
    }
    if (req.method === 'POST' && url.pathname === '/api/bili-pocket/login/poll') {
      const body = await readBody(req)
      const result = await client.pollQrLogin(String(body.qrcodeKey || ''))
      if (result.status === 'success') {
        let device = {}
        try { device = await client.deviceCookies() } catch {}
        await saveCredentials({ ...result.credential, ...device })
        const account = await getAccount(true)
        await startInteractions()
        return sendJson(res, 200, { ok: true, status: 'success', account })
      }
      return sendJson(res, 200, { ok: true, ...result })
    }
    if (req.method === 'POST' && url.pathname === '/api/bili-pocket/logout') {
      await ctx.credentials.deleteRecord(ACCOUNT_KEY)
      interactions.stop()
      interactionStarted = false
      accountCache = { at: 0, value: null }
      return sendJson(res, 200, { ok: true })
    }
    if (req.method === 'GET' && url.pathname === '/api/bili-pocket/icon.png') {
      const bytes = await fs.readFile(new URL('./icon.png', import.meta.url))
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-cache' })
      return res.end(bytes)
    }
    return sendJson(res, 404, { ok: false, error: 'unknown route' })
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: '/api/bili-pocket',
    handler: async (req, res) => {
      try { await handle(req, res) } catch (error) {
        log(`${req.method} ${req.url}: ${error.message}`, 'warn')
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: error.message, code: error.code })
      }
    },
  }), 'bili-pocket: HTTP routes')

  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt) {
    ctx.effect(() => systemPrompt.section({
      name: 'bili-pocket', order: 350, interpolate: false,
      text: '口袋鱼塘提供 bili_pocket_* 工具。主人评论 @ 和私信由后台监听；用户明确要求操作 B站时，先读取真实视频/评论上下文，再调用对应工具。评论发送后报告真实 rpid 或错误，不把 HTTP 请求当成公开可见证明。',
    }), 'bili-pocket: tool guidance')
  }

  log(`插件已装配，数据目录 ${getConfig().dataDir || defaultDataDir()}`)
}
