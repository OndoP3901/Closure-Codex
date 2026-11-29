const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { once, on, EventEmitter } = require('node:events')
const { setImmediate: settle } = require('node:timers/promises')
const { createLinkedState } = require('../../shared/companion/linked-state.cjs')

test('DSH desktop observes native wallet and task data without loading a companion plugin', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../dsh/renderer.js'), 'utf8')
  const browser = {
    location: { protocol: 'dsh-app:', hostname: 'app' },
    document: { body: {} }, crypto, AbortController, AbortSignal, createLinkedState,
  }
  browser.window = browser.top = browser
  vm.createContext(browser)
  vm.runInContext(`${source}\ninstallDshBridge(() => () => {}, createLinkedState)`, browser)
  let module
  browser.__ModuleLoader__ = { load: registration => { module = registration.factory() } }
  browser.__ModuleLoader__.load({
    id: '@deepseek-ai/dsh-client-ui-settings-account',
    factory: () => ({ apply() {} }),
  })
  const notifications = new EventEmitter()
  const changes = new EventEmitter()
  const stream = new EventEmitter()
  const id = 'session-test'
  const expectedPrompt = 'private test prompt'
  let tracked = 0
  let pendingBalance = { ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: '0' }],
    bonusWallets: [{ currency: 'USD', balance: '12.34', note: 'private field' }] } }
  module.apply({
    effect() {},
    on: (name, listener) => {
      changes.on(name, listener)
      return () => changes.off(name, listener)
    },
    locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
    get: name => name === 'accountUi' ? { clientMetadata: locale => ({ locale }) } : undefined,
    remote: {
      $on: (name, listener) => {
        notifications.on(name, listener)
        return () => notifications.off(name, listener)
      },
      account: { getBalance: async () => pendingBalance },
      session: {
        list: async () => ({ ok: true, value: { items: [
          { sessionId: id, agentAvailable: true },
          { sessionId: 'child', origin: 'subagent', running: true },
        ] } }),
        async *follow(request, signal) {
          assert.equal(request.address.sessionId, id)
          assert.equal(request.assistantStream, true)
          const frames = on(stream, 'frame', { signal })
          tracked++
          yield { type: 'snapshot', records: [], cursor: 0, header: {} }
          for await (const [frame] of frames) yield frame
        },
      },
    },
  })
  const update = (theme = false, linked = true) =>
    JSON.parse(JSON.stringify(browser.__closureDsh.update({ theme, linked })))
  assert.equal(update(true).themed, true)
  await settle()
  assert.equal(tracked, 1)
  assert.equal(update().themed, false)
  assert.deepEqual(update().balance, {
    status: 'ready', wallets: [{ currency: 'CNY', balance: '0' }],
    bonusWallets: [{ currency: 'USD', balance: '12.34' }],
  })

  const emit = (seq, type, data) => stream.emit('frame', {
    type: 'event', event: { seq, type, time: Date.now(), data },
  })
  emit(1, 'turn/start', {})
  emit(2, 'user/message', { content: expectedPrompt })
  stream.emit('frame', { type: 'assistant-stream', frame: { type: 'chunk', chunk: { type: 'text-delta', text: 'private reply' } } })
  await settle()
  assert.equal(update().state.conversations[0].work.mode, 'outputting')
  emit(3, 'assistant/message', { usage: { totalTokens: 23 } })
  emit(3, 'assistant/message', { usage: { totalTokens: 23 } })
  emit(4, 'tool/call', { name: 'read_file', callId: 'test' })
  emit(5, 'tool/result', { message: { toolCallId: 'test', isError: true } })
  emit(6, 'turn/end', { reason: { kind: 'completed' } })
  await settle()
  const { state } = update()
  const [session] = state.conversations
  assert.equal(session.turnStartSeq, 1)
  assert.equal(session.turnEnd.kind, 'completed')
  assert.equal(session.turnEnd.seq, 1)
  assert.deepEqual(session.tools, { ok: 0, fail: 1 })
  assert.deepEqual(session.closureCompanion.tokenUsage, { turn: 23, total: 23 })
  assert.doesNotMatch(JSON.stringify(state), /private test prompt|private reply/)

  await settle()
  pendingBalance = { ok: true, value: null }
  changes.emit('account-ui/change', { view: { status: 'signed-out' } }, true)
  assert.equal(update().balance.status, 'signed-out')
  await settle()
  assert.equal(update().balance.status, 'signed-out')
  const closed = once(stream, 'removeListener')
  assert.equal(update(false, false).state, undefined)
  await closed
  assert.equal(notifications.listenerCount('api-session/added'), 0)
})
