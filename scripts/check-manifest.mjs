import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
if (pkg.name !== 'dsh-bili-pocket') throw new Error('package name mismatch')
if (!pkg.dsh?.bundle?.patch) throw new Error('missing bundle patch')
for (const locale of ['zh', 'en']) {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'locale', `${locale}.json`), 'utf8'))
  if (!data.meta?.title || !data.meta?.description) throw new Error(`missing locale metadata: ${locale}`)
}
for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md']) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`missing file: ${file}`)
}
console.log('manifest and metadata checks passed')
