import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

export const STATE_VERSION = 1

export function beijingDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date)
}

export function defaultDataDir() {
  if (process.platform === 'win32' && process.env.DSH_BILI_POCKET_DATA !== '') {
    return process.env.DSH_BILI_POCKET_DATA || 'D:\\DSH\\bili-pocket'
  }
  return path.join(os.homedir(), '.dsh', 'bili-pocket')
}

export function initialState() {
  return {
    version: STATE_VERSION,
    paused: false,
    globalInstruction: '',
    seenEvents: {},
    seenVideos: {},
    sentComments: {},
    daily: { day: beijingDay(), ownerReplies: 0, discussions: 0, privateCommands: 0 },
    lastPoll: {},
    lastRun: null,
  }
}

async function atomicWrite(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(temp, text, 'utf8')
  await fs.rename(temp, file)
}

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return structuredClone(fallback)
    throw new Error(`读取 ${path.basename(file)} 失败：${error.message}`, { cause: error })
  }
}

export class PocketStore {
  constructor(dataDir) {
    this.dataDir = dataDir
    this.file = path.join(dataDir, 'state.json')
    this.journalFile = path.join(dataDir, 'interactions.jsonl')
    this.state = initialState()
    this.queue = Promise.resolve()
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true })
    const saved = await readJson(this.file, initialState())
    if (saved.version !== STATE_VERSION) throw new Error(`不支持的状态版本：${saved.version}`)
    this.state = { ...initialState(), ...saved }
    this.rollDay()
    await this.save()
    return this
  }

  rollDay() {
    const day = beijingDay()
    if (this.state.daily?.day !== day) {
      this.state.daily = { day, ownerReplies: 0, discussions: 0, privateCommands: 0 }
    }
  }

  snapshot() {
    this.rollDay()
    return structuredClone(this.state)
  }

  async save() {
    await atomicWrite(this.file, `${JSON.stringify(this.state, null, 2)}\n`)
  }

  update(mutator) {
    const run = this.queue.then(async () => {
      this.rollDay()
      const result = await mutator(this.state)
      this.prune()
      await this.save()
      return result
    })
    this.queue = run.catch(() => {})
    return run
  }

  prune() {
    for (const [key, limit] of [['seenEvents', 6000], ['sentComments', 3000], ['seenVideos', 5000]]) {
      const entries = Object.entries(this.state[key] || {})
      if (entries.length <= limit) continue
      entries.sort((a, b) => Number(a.value?.at || 0) - Number(b.value?.at || 0))
      this.state[key] = Object.fromEntries(entries.slice(-limit))
    }
  }

  async hasEvent(id) {
    return Boolean(this.state.seenEvents[id])
  }

  async markEvent(id, value) {
    return this.update(state => {
      state.seenEvents[id] = { at: Date.now(), ...value }
    })
  }

  async appendJournal(entry) {
    const safe = structuredClone(entry)
    delete safe.cookie
    delete safe.credentials
    const line = `${JSON.stringify({ at: new Date().toISOString(), ...safe })}\n`
    await fs.mkdir(this.dataDir, { recursive: true })
    await fs.appendFile(this.journalFile, line, 'utf8')
  }

  async readJournal(limit = 100) {
    try {
      const text = await fs.readFile(this.journalFile, 'utf8')
      return text.trim().split('\n').filter(Boolean).slice(-limit).map(line => JSON.parse(line)).reverse()
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
  }

  async writeReport(day, markdown) {
    const file = path.join(this.dataDir, 'reports', `${day}.md`)
    await atomicWrite(file, markdown)
    return file
  }
}
