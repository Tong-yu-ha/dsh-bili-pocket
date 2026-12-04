import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

test('Client 模块注册设置页、图标和完整双语字典', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let definition
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { definition = value } } },
    console,
  }
  vm.runInNewContext(source, sandbox)
  const module = definition.factory(() => ({}))
  const dictionaries = {}
  const slots = []
  const ctx = {
    locale: {
      register(ns, values) { dictionaries[ns] = values; return () => {} },
      bind() { return key => key },
    },
    slots: {
      inject(_name, register) { register() },
      register(options) { slots.push(options); return () => {} },
    },
    effect(fn) { return fn() },
  }
  module.apply(ctx)
  assert.ok(slots.some(slot => slot.id === 'bili-pocket' && slot.name === 'settings.section'))
  assert.ok(slots.some(slot => slot.id === 'bili-pocket' && slot.name === 'settings.section.icon'))
  const { zh, en } = dictionaries.biliPocket
  const used = [...new Set([...source.matchAll(/\bt\('([^']+)'\)/g)].map(match => match[1]))]
  for (const key of used) {
    assert.ok(zh[key], `zh missing ${key}`)
    assert.ok(en[key], `en missing ${key}`)
  }
})
