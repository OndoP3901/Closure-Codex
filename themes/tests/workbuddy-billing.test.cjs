const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { randomUUID } = require('node:crypto')
const { setImmediate: settle } = require('node:timers/promises')

const bridge = fs.readFileSync(require.resolve('../../shared/companion/workbuddy-renderer.js'), 'utf8')

function openBridge(t, account, listScope = async () => ({ items: [] })) {
  const events = new Map()
  const conversations = { on: (name, listener) => events.set(name, listener), onConversationChanged() {}, listScope }
  const wb = { account, conversations, on(name, listener) { events.set(name, listener) } }
  const window = { wb }
  vm.runInNewContext(bridge, { window, crypto: { randomUUID }, setTimeout, clearTimeout, setInterval, clearInterval })
  const pet = window.__closureCompanionBridge
  t.after(() => pet.dispose())
  return { snapshot: () => pet.snapshot().billing, changeAccount: () => events.get('wb.account.changed')(),
    state: () => structuredClone(pet.snapshot()), emit: (name, ...args) => events.get(name)(...args) }
}

test('WorkBuddy billing preserves zero, unlimited and signed-out as distinct states', async t => {
  let response = { creditsLeft: 0, creditsTotal: 200, resources: [{ private: true }] }
  const pet = openBridge(t, { billing: async () => response, status: async () => 'unauthenticated' })
  assert.equal(pet.snapshot().status, 'checking')
  await settle()
  assert.equal(JSON.stringify(pet.snapshot()), '{"status":"ready","balance":"0"}')
  for (const [value, expected] of [
    [{ creditsLeft: -1, unlimited: true }, { status: 'ready', unlimited: true }],
    [undefined, { status: 'signed-out' }],
  ]) {
    response = value
    pet.changeAccount()
    assert.equal(pet.snapshot().status, 'checking')
    await settle()
    assert.deepEqual(JSON.parse(JSON.stringify(pet.snapshot())), expected)
  }
})

test('a billing response from the previous WorkBuddy account is discarded', async t => {
  let complete, calls = 0
  const pet = openBridge(t, {
    billing: () => ++calls === 1 ? new Promise(resolve => { complete = resolve }) : Promise.resolve({ creditsLeft: '2.75' }),
    status: async () => 'authenticated',
  })
  pet.snapshot()
  pet.changeAccount()
  complete({ creditsLeft: 99 })
  await settle()
  assert.equal(pet.snapshot().status, 'checking')
  await settle()
  assert.equal(pet.snapshot().balance, '2.75')
})

test('only confirmed local top-level conversations can publish WorkBuddy activity', async t => {
  let finishList
  const pet = openBridge(t, { billing: async () => ({ creditsLeft: 0 }) },
    () => new Promise(resolve => { finishList = resolve }))
  const main = { id: 'main', state: 'idle', transport: 'local' }
  const child = { id: 'child', state: 'idle', parentConversationId: 'main' }
  const hidden = { id: 'hidden', state: 'idle', visibility: 'hidden' }
  const cloud = { id: 'cloud', state: 'idle', transport: 'cloud' }
  const activity = id => {
    pet.emit('wb:conversation:stateChange', { conversationId: id, to: 'working' })
    pet.emit('requestUpdated', id, 'r', 'm', { type: 'agent_message_chunk' })
    pet.emit('wb:conversation:permission', { conversationId: id, permission: { category: 'question', id: 'q' } })
  }
  activity('unknown')
  pet.emit('wb:conversations:listChanged', { added: [main, child, hidden, cloud] })
  for (const row of [main, child, hidden, cloud]) activity(row.id)
  assert.deepEqual(pet.state().sessions.map(row => row.id), ['main'])
  assert.deepEqual(pet.state().events.map(event => [event.id, event.kind]),
    [['main', 'start'], ['main', 'mode'], ['main', 'question']])
  pet.emit('wb:conversation:infoChange', { info: { ...main, visibility: 'hidden' } })
  pet.emit('wb:conversation:infoChange', { info: { id: 'main', state: 'working' } })
  activity('main')
  finishList({ items: [main] })
  await settle()
  assert.deepEqual(pet.state().sessions, [])
  assert.deepEqual(pet.state().events, [])
  pet.emit('wb:conversations:listChanged', { added: [main] })
  activity('main')
  assert.equal(pet.state().events.length, 3)
  pet.emit('wb:conversations:listChanged', { deleted: ['main'] })
  activity('main')
  assert.deepEqual(pet.state().sessions, [])
  assert.deepEqual(pet.state().events, [])
})
