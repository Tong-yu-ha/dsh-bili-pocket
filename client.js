window.__ModuleLoader__.load({
  id: 'dsh-bili-pocket',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const zh = {
      title: '口袋鱼塘', subtitle: '主人 @ 优先回答，刷视频后参与讨论，私信可以遥控。',
      refresh: '刷新', save: '保存设置', saved: '设置已保存', account: 'B站账号', login: '扫码登录',
      logout: '退出登录', loginHint: '用手机 B站扫码并确认，二维码约 180 秒有效。',
      ownerUid: '主人 UID', dataDir: '数据目录（修改后重启）', notLogin: '尚未登录',
      notificationLimited: 'B站账号没有开放“所有人 @ 提醒”，请在 B站消息设置中调整。',
      interaction: '互动控制', pause: '暂停互动', resume: '恢复互动', poll: '立即检查 @ / 私信',
      run: '刷一轮', keyword: '本次关键词（留空用关注方向）', running: '上一轮正在运行',
      switches: '互动方式', autoReplyOwner: '主人 @ 自动回答', autoReplyOthers: '参与观众回复与追聊',
      autoDiscuss: '看完视频主动参与讨论', privateControl: '主人私信遥控', allowTopLevel: '允许发表新评论',
      autoRun: '定时自动刷视频', numbers: '频率与额度', pollSeconds: '通知轮询秒数',
      dailyLimit: '每日主动讨论上限', perRound: '每轮讨论上限', runMinutes: '自动刷间隔（分钟）',
      model: '模型线路', provider: 'Provider（留空跟随 DSH 默认）', modelId: 'Model（留空跟随默认）',
      keywords: '关注关键词（一行一个）', persona: '大肥鱼人设', journal: '最近互动记录',
      report: '今日日报', empty: '暂无内容', loading: '正在读取…', error: '操作失败',
      confirmLogout: '确定删除本插件保存的 B站登录态吗？', loginStarted: '二维码已生成，请扫码',
      loginSuccess: '登录成功', expired: '二维码已过期，请重新生成', close: '关闭',
      runningState: '运行中', pausedState: '已暂停', enabled: '启用口袋鱼塘',
      ownerShort: '主人回复', discussionShort: '主动讨论',
    }
    const en = {
      title: 'Pocket Pond', subtitle: 'Owner mentions come first, with real discussions and private-message controls.',
      refresh: 'Refresh', save: 'Save settings', saved: 'Settings saved', account: 'Bilibili account', login: 'Sign in with QR code',
      logout: 'Sign out', loginHint: 'Scan with the Bilibili mobile app. The code expires in about 180 seconds.',
      ownerUid: 'Owner UID', dataDir: 'Data directory (restart after changing)', notLogin: 'Not signed in',
      notificationLimited: 'This Bilibili account is not accepting mentions from everyone. Check its message settings.',
      interaction: 'Interaction controls', pause: 'Pause interactions', resume: 'Resume interactions', poll: 'Check mentions and messages now',
      run: 'Run a round', keyword: 'Keyword for this round (optional)', running: 'The previous round is still running',
      switches: 'Interaction modes', autoReplyOwner: 'Reply to owner mentions', autoReplyOthers: 'Join replies and follow-ups',
      autoDiscuss: 'Join discussions after watching', privateControl: 'Owner private-message controls', allowTopLevel: 'Allow new top-level comments',
      autoRun: 'Run automatically', numbers: 'Frequency and limits', pollSeconds: 'Polling interval in seconds',
      dailyLimit: 'Daily discussion limit', perRound: 'Discussion limit per round', runMinutes: 'Automatic interval in minutes',
      model: 'Model route', provider: 'Provider (blank uses DSH default)', modelId: 'Model (blank uses default)',
      keywords: 'Keywords (one per line)', persona: 'Companion persona', journal: 'Recent interactions',
      report: 'Today’s report', empty: 'Nothing here yet', loading: 'Loading…', error: 'Action failed',
      confirmLogout: 'Remove the Bilibili credential saved by this plugin?', loginStarted: 'QR code ready',
      loginSuccess: 'Signed in', expired: 'QR code expired', close: 'Close',
      runningState: 'Running', pausedState: 'Paused', enabled: 'Enable Pocket Pond',
      ownerShort: 'Owner replies', discussionShort: 'Discussions',
    }
    const CSS = `
      .bp{max-width:1100px;margin:0 auto;padding:20px;display:flex;flex-direction:column;gap:16px;color:inherit}
      .bp-head{display:flex;align-items:center;gap:12px}.bp-head h2{margin:0;font-size:22px}.bp-head p{margin:4px 0 0;opacity:.65}
      .bp-head-actions{margin-left:auto;display:flex;gap:8px;flex-shrink:0}.bp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}
      .bp-card{border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:16px;padding:16px;background:color-mix(in srgb,currentColor 3%,transparent)}
      .bp-card h3{margin:0 0 12px;font-size:15px}.bp-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:10px 0}
      .bp-field{display:flex;flex-direction:column;gap:6px;margin:10px 0}.bp-field>span{font-size:12px;opacity:.72}
      .bp input[type=text],.bp input[type=number],.bp textarea{width:100%;box-sizing:border-box;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:9px;padding:9px 10px;background:transparent;color:inherit;font:inherit}
      .bp textarea{min-height:88px;resize:vertical}.bp button{border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:9px;padding:8px 13px;background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;cursor:pointer;font:inherit}
      .bp button:hover{background:color-mix(in srgb,currentColor 12%,transparent)}.bp button:disabled{opacity:.45;cursor:default}.bp button{white-space:nowrap}
      .bp button.bp-primary{background:#3478f6;border-color:#3478f6;color:white}.bp-toggle{display:flex;align-items:center;gap:8px;margin:10px 0;cursor:pointer}
      .bp-notice{padding:10px 12px;border-radius:10px;background:color-mix(in srgb,#3478f6 12%,transparent);white-space:pre-wrap}
      .bp-error{background:color-mix(in srgb,#e74c3c 12%,transparent)}.bp-qr{display:block;width:220px;height:220px;background:white;border-radius:12px;padding:8px}
      .bp-log{display:flex;flex-direction:column;gap:8px;max-height:420px;overflow:auto}.bp-log-item{padding:10px;border-radius:10px;background:color-mix(in srgb,currentColor 5%,transparent)}
      .bp-log-item small{opacity:.55}.bp-log-item div{margin-top:4px;white-space:pre-wrap;word-break:break-word}.bp pre{white-space:pre-wrap;word-break:break-word;max-height:480px;overflow:auto;font:inherit;line-height:1.65}
      .bp-muted{opacity:.6}.bp-pill{font-size:12px;padding:3px 8px;border-radius:20px;background:color-mix(in srgb,currentColor 9%,transparent)}
      @media(max-width:600px){.bp{padding:12px}.bp-head{flex-wrap:wrap}.bp-head-actions{margin-left:0}.bp-grid{grid-template-columns:1fr}}
    `

    async function api(path, options = {}) {
      const response = await fetch(`/api/bili-pocket/${path}`, {
        ...options,
        headers: { 'content-type': 'application/json', ...(options.headers || {}) },
      })
      const data = await response.json()
      if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`)
      return data
    }

    function FishIcon({ size = 28 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 64 64', 'aria-hidden': true }, [
        h('rect', { key: 'bg', x: 2, y: 2, width: 60, height: 60, rx: 16, fill: '#17253f' }),
        h('path', { key: 'body', d: 'M10 33c0-13 11-22 26-22 13 0 22 8 22 18 0 6-3 10-8 12 4 2 6 5 6 9 0 8-10 12-20 10C24 59 14 53 11 44c-1-3-1-7-1-11z', fill: '#55bffa' }),
        h('circle', { key: 'e1', cx: 28, cy: 29, r: 2.6, fill: '#17253f' }),
        h('circle', { key: 'e2', cx: 43, cy: 29, r: 2.6, fill: '#17253f' }),
        h('path', { key: 'smile', d: 'M31 38c4 3 8 3 12 0', fill: 'none', stroke: '#17253f', strokeWidth: 2.4, strokeLinecap: 'round' }),
      ])
    }

    function Panel({ t }) {
      const [status, setStatus] = useState(null)
      const [draft, setDraft] = useState(null)
      const [journal, setJournal] = useState([])
      const [report, setReport] = useState('')
      const [notice, setNotice] = useState('')
      const [failed, setFailed] = useState('')
      const [busy, setBusy] = useState(false)
      const [keyword, setKeyword] = useState('')
      const [login, setLogin] = useState(null)

      async function refresh() {
        try {
          const [next, logs, daily] = await Promise.all([api('status'), api('journal?limit=60'), api('report')])
          setStatus(next)
          setDraft(previous => previous || next.config)
          setJournal(logs.items || [])
          setReport(daily.text || '')
          setFailed(next.accountError || '')
        } catch (error) { setFailed(error.message) }
      }
      useEffect(() => {
        void refresh()
        const timer = setInterval(refresh, 10000)
        return () => clearInterval(timer)
      }, [])
      useEffect(() => {
        if (!login?.qrcodeKey) return
        const timer = setInterval(async () => {
          try {
            const result = await api('login/poll', { method: 'POST', body: JSON.stringify({ qrcodeKey: login.qrcodeKey }) })
            if (result.status === 'success') {
              setLogin(null); setNotice(t('loginSuccess')); setDraft(null); await refresh()
            } else if (result.status === 'expired') {
              setLogin(null); setFailed(t('expired'))
            }
          } catch (error) { setFailed(error.message); setLogin(null) }
        }, 2000)
        return () => clearInterval(timer)
      }, [login?.qrcodeKey])

      async function action(fn, success) {
        setBusy(true); setFailed(''); setNotice('')
        try { await fn(); if (success) setNotice(success); await refresh() }
        catch (error) { setFailed(error.message) }
        finally { setBusy(false) }
      }
      function update(key, value) { setDraft(current => ({ ...current, [key]: value })) }
      function textField(key, label, textarea = false) {
        return h('label', { className: 'bp-field', key }, [
          h('span', { key: 'label' }, label),
          h(textarea ? 'textarea' : 'input', {
            key: 'input', ...(textarea ? {} : { type: 'text' }), value: draft?.[key] ?? '',
            onChange: event => update(key, event.target.value),
          }),
        ])
      }
      function numberField(key, label) {
        return h('label', { className: 'bp-field', key }, [
          h('span', { key: 'label' }, label),
          h('input', { key: 'input', type: 'number', value: draft?.[key] ?? 0, onChange: event => update(key, event.target.value) }),
        ])
      }
      function toggle(key, label) {
        return h('label', { className: 'bp-toggle', key }, [
          h('input', { key: 'input', type: 'checkbox', checked: Boolean(draft?.[key]), onChange: event => update(key, event.target.checked) }),
          h('span', { key: 'label' }, label),
        ])
      }
      async function save() {
        const next = { ...draft }
        for (const key of ['pollSeconds', 'dailyDiscussionLimit', 'perRoundDiscussionLimit', 'autoRunMinutes', 'writeCooldownSeconds', 'searchVideoLimit', 'maxCommentChars']) {
          next[key] = Math.round(Number(next[key]))
        }
        await action(() => api('config', { method: 'POST', body: JSON.stringify(next) }), t('saved'))
        setDraft(null)
      }
      const state = status?.state || {}
      const account = status?.account
      return h('div', { className: 'bp' }, [
        h('style', { key: 'css' }, CSS),
        h('div', { className: 'bp-head', key: 'head' }, [
          h(FishIcon, { key: 'icon' }),
          h('div', { key: 'title' }, [h('h2', { key: 'h' }, t('title')), h('p', { key: 'p' }, t('subtitle'))]),
          h('div', { className: 'bp-head-actions', key: 'actions' }, [
            h('button', { key: 'refresh', type: 'button', onClick: refresh }, t('refresh')),
            h('button', { key: 'save', type: 'button', className: 'bp-primary', disabled: busy || !draft, onClick: save }, t('save')),
          ]),
        ]),
        notice ? h('div', { className: 'bp-notice', key: 'notice' }, notice) : null,
        failed ? h('div', { className: 'bp-notice bp-error', key: 'error' }, `${t('error')}: ${failed}`) : null,
        h('div', { className: 'bp-grid', key: 'main' }, [
          h('section', { className: 'bp-card', key: 'account' }, [
            h('h3', { key: 'h' }, t('account')),
            h('div', { className: 'bp-row', key: 'who' }, [
              h('span', { className: 'bp-pill', key: 'pill' }, account ? `${account.name} · UID ${account.mid}` : t('notLogin')),
            ]),
            account?.notification && (account.notification.setAt !== 0 || account.notification.msgNotify !== 1)
              ? h('p', { className: 'bp-notice bp-error', key: 'notification-warning' }, t('notificationLimited')) : null,
            textField('ownerUid', t('ownerUid')),
            textField('dataDir', t('dataDir')),
            h('div', { className: 'bp-row', key: 'login-buttons' }, [
              h('button', { key: 'login', type: 'button', className: 'bp-primary', disabled: busy, onClick: () => action(async () => {
                const result = await api('login/start', { method: 'POST', body: '{}' }); setLogin(result); setNotice(t('loginStarted'))
              }) }, t('login')),
              account ? h('button', { key: 'logout', type: 'button', onClick: () => { if (window.confirm(t('confirmLogout'))) void action(() => api('logout', { method: 'POST', body: '{}' })) } }, t('logout')) : null,
            ]),
            h('p', { className: 'bp-muted', key: 'hint' }, t('loginHint')),
            login?.qr ? h('img', { className: 'bp-qr', key: 'qr', src: login.qr, alt: t('login') }) : null,
          ]),
          h('section', { className: 'bp-card', key: 'control' }, [
            h('h3', { key: 'h' }, t('interaction')),
            h('div', { className: 'bp-row', key: 'state' }, [
              h('span', { className: 'bp-pill', key: 'paused' }, state.paused ? t('pausedState') : t('runningState')),
              h('span', { className: 'bp-pill', key: 'today' }, `${t('ownerShort')} ${state.daily?.ownerReplies || 0} · ${t('discussionShort')} ${state.daily?.discussions || 0}`),
            ]),
            h('div', { className: 'bp-row', key: 'buttons' }, [
              h('button', { key: 'pause', type: 'button', onClick: () => action(() => api('control', { method: 'POST', body: JSON.stringify({ paused: !state.paused }) })) }, state.paused ? t('resume') : t('pause')),
              h('button', { key: 'poll', type: 'button', disabled: busy, onClick: () => action(() => api('poll', { method: 'POST', body: '{}' })) }, t('poll')),
            ]),
            h('label', { className: 'bp-field', key: 'keyword' }, [
              h('span', { key: 'label' }, t('keyword')),
              h('input', { key: 'input', type: 'text', value: keyword, onChange: event => setKeyword(event.target.value) }),
            ]),
            h('button', { key: 'run', type: 'button', className: 'bp-primary', disabled: busy || status?.running, onClick: () => action(() => api('run', { method: 'POST', body: JSON.stringify({ keyword }) })) }, status?.running ? t('running') : t('run')),
          ]),
          h('section', { className: 'bp-card', key: 'switches' }, [
            h('h3', { key: 'h' }, t('switches')),
            toggle('enabled', t('enabled')), toggle('autoReplyOwner', t('autoReplyOwner')), toggle('autoReplyOthers', t('autoReplyOthers')),
            toggle('autoDiscuss', t('autoDiscuss')), toggle('privateControl', t('privateControl')),
            toggle('allowTopLevel', t('allowTopLevel')), toggle('autoRun', t('autoRun')),
          ]),
          h('section', { className: 'bp-card', key: 'numbers' }, [
            h('h3', { key: 'h' }, t('numbers')),
            numberField('pollSeconds', t('pollSeconds')), numberField('dailyDiscussionLimit', t('dailyLimit')),
            numberField('perRoundDiscussionLimit', t('perRound')), numberField('autoRunMinutes', t('runMinutes')),
          ]),
          h('section', { className: 'bp-card', key: 'model' }, [
            h('h3', { key: 'h' }, t('model')),
            textField('provider', t('provider')), textField('model', t('modelId')),
          ]),
          h('section', { className: 'bp-card', key: 'preferences' }, [
            textField('keywords', t('keywords'), true), textField('persona', t('persona'), true),
          ]),
        ]),
        h('section', { className: 'bp-card', key: 'journal' }, [
          h('h3', { key: 'h' }, t('journal')),
          h('div', { className: 'bp-log', key: 'list' }, journal.length ? journal.map((item, index) => h('div', { className: 'bp-log-item', key: `${item.at}-${index}` }, [
            h('small', { key: 'meta' }, `${item.at || ''} · ${item.type || ''}`),
            h('div', { key: 'text' }, item.event?.message || item.message || item.response || item.text || item.error || item.detail || JSON.stringify(item).slice(0, 300)),
          ])) : h('p', { className: 'bp-muted', key: 'empty' }, t('empty'))),
        ]),
        h('section', { className: 'bp-card', key: 'report' }, [
          h('h3', { key: 'h' }, t('report')),
          report ? h('pre', { key: 'text' }, report) : h('p', { className: 'bp-muted', key: 'empty' }, t('empty')),
        ]),
      ])
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('biliPocket', { zh, en }), 'bili-pocket: locale')
        const translate = ctx.locale.bind('biliPocket')
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'bili-pocket', order: 35,
          label: () => translate('title'), locale: 'biliPocket',
        }, Panel))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon', id: 'bili-pocket',
        }, FishIcon))
      },
    }
  },
})
