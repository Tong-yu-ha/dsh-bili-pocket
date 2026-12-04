import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function candidateDirs() {
  const dirs = []
  const add = value => { if (value && !dirs.includes(value)) dirs.push(value) }
  if (process.env.DSH_HOST_MODULES) add(process.env.DSH_HOST_MODULES)
  if (process.resourcesPath) {
    add(path.join(process.resourcesPath, 'app', 'node_modules'))
    add(path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules'))
  }
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  try {
    for (const profile of fs.readdirSync(path.join(home, 'profiles'))) {
      add(path.join(home, 'profiles', profile, 'node_modules'))
    }
  } catch {}
  add(path.join(packageRoot, 'node_modules'))
  return dirs
}

export async function importHostPackage(name) {
  for (const dir of candidateDirs()) {
    try {
      const require = createRequire(path.join(dir, 'bili-pocket-resolver.cjs'))
      const entry = require.resolve(name)
      return await import(pathToFileURL(entry).href)
    } catch {}
  }
  return import(name)
}

export async function loadHostDeps() {
  const notes = []
  let z = null
  let defineTool = options => options
  try {
    const module = await importHostPackage('@deepseek-ai/schemastery')
    z = module.default || module
    notes.push('schemastery resolved')
  } catch (error) { notes.push(`schemastery unavailable: ${error.message}`) }
  try {
    const module = await importHostPackage('@deepseek-ai/dsh-tools')
    if (module.defineTool) defineTool = module.defineTool
    notes.push('dsh-tools resolved')
  } catch (error) { notes.push(`dsh-tools fallback: ${error.message}`) }
  return { z, defineTool, notes }
}
