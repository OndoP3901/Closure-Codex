// Executed only in the installed WorkBuddy main renderer. No UI changes.
(() => {
  const existing = window.__closureCompanionBridge
  if (existing?.version === 3 && existing.billingVersion === 1) return true
  window.__closureCompanionBridge?.dispose()
  const wb = window.wb
  if (!wb?.conversations?.on || !wb?.on) return false
  const sessions = new Map(), tools = new Set(), questions = new Set(), modes = new Map(), disposers = []
  let events = [], changedDuringList
  let sequence = 0, stopped = false, accountRevision = 0, leaseAt = Date.now()
  let billing = { status: 'checking' }, nextBillingAt = 0, billingPending = false
  async function readBilling() {
    const value = await wb.account.billing()
    if (value?.unlimited === true) return { status: 'ready', unlimited: true }
    const amount = value?.creditsLeft
    if (typeof amount === 'number' || typeof amount === 'string') {
      const balance = String(amount).trim()
      if (/^-?\d+(?:\.\d+)?$/.test(balance) && balance.length < 64 && Number.isFinite(Number(balance))) {
        return { status: 'ready', balance }
      }
    }
    const status = await wb.account.status()
    return { status: status === 'unauthenticated' ? 'signed-out' : 'unavailable' }
  }
  async function refreshBilling() {
    if (billingPending || Date.now() < nextBillingAt) return
    billingPending = true
    const revision = accountRevision
    nextBillingAt = Date.now() + 60000
    let timer
    try {
      const timeout = new Promise(resolve => { timer = setTimeout(() => resolve({ status: 'unavailable' }), 15000) })
      const result = await Promise.race([readBilling(), timeout])
      if (!stopped && revision === accountRevision) billing = result
    } catch {
      if (!stopped && revision === accountRevision) billing = { status: 'unavailable' }
    } finally {
      clearTimeout(timer)
      billingPending = false
      if (billing.status === 'unavailable') nextBillingAt = Math.min(nextBillingAt, Date.now() + 5000)
    }
  }
  const instance = crypto.randomUUID()
  const active = state => ['planning', 'working', 'pending'].includes(state)
  const emit = (id, kind, data = {}) => {
    const current = sessions.get(id)
    if (stopped || !current) return
    if (kind === 'mode') {
      const previous = modes.get(id)
      if (previous?.mode === data.mode && Date.now() - previous.at < 700) return
      modes.set(id, { mode: data.mode, at: Date.now() })
    }
    const at = Date.now()
    if (kind === 'end') nextBillingAt = 0
    current.lastActivityAt = at
    events.push({ seq: ++sequence, id, kind, data, at })
    if (events.length > 1200) events.splice(0, events.length - 1200)
  }
  function forget(id) {
    if (!sessions.delete(id)) return
    modes.delete(id)
    for (const keys of [tools, questions]) {
      for (const key of keys) if (key.startsWith(id + ':')) keys.delete(key)
    }
    events = events.filter(event => event.id !== id)
  }
  function info(value, initial = false, canAdd = true) {
    if (typeof value?.id !== 'string' || !value.id) return false
    if (value.visibility === 'hidden' || value.parentConversationId || value.origin === 'subagent' ||
        (value.transport && value.transport !== 'local')) {
      forget(value.id)
      return true
    }
    const state = value.state
    const previous = sessions.get(value.id)
    if (typeof state !== 'string' || (!previous && !canAdd)) return false
    sessions.set(value.id, { id: value.id, state, lastActivityAt: value.lastActivityAt ?? previous?.lastActivityAt ?? value.updatedAt ?? 0 })
    if (initial || previous?.state === state) return true
    if (active(state) && !active(previous?.state)) emit(value.id, 'start')
    else if (previous && active(previous.state) && !active(state)) emit(value.id, 'end', {
      kind: ['error', 'failed'].includes(state) ? 'error' : state === 'terminated' ? 'interrupted' : 'completed',
    })
    return true
  }
  function changeInfo(value, canAdd = false) {
    if (info(value, false, canAdd)) changedDuringList?.add(value.id)
  }
  function chunk(id, requestId, messageId, value) {
    if (!sessions.has(id) || !value || typeof value !== 'object') return
    const type = value.sessionUpdate || value.type
    if (type === 'agent_message_chunk') emit(id, 'mode', { mode: 'outputting' })
    else if (type === 'agent_thought_chunk') emit(id, 'mode', { mode: 'thinking' })
    if (type === 'tool_call' || type === 'tool_call_update') {
      const key = `${id}:${value.toolCallId || messageId}`
      const status = String(value.status || '').toLowerCase()
      if (type === 'tool_call' && !tools.has(key)) emit(id, 'mode', { mode: 'thinking' })
      if (['completed', 'success', 'succeeded', 'done', 'failed', 'error', 'failure'].includes(status) && !tools.has(key)) {
        tools.add(key)
        emit(id, 'tool', { failed: ['failed', 'error', 'failure'].includes(status) })
      }
      const name = value._meta?.['codebuddy.ai/toolName'] || value.name || value.title || ''
      if (/^(?:AskUserQuestion|ask_user_question|ask_user|request_user_input)$/i.test(name) || questions.has(key)) {
        if (!questions.has(key) && !tools.has(key)) { questions.add(key); emit(id, 'question') }
        else if (questions.has(key) && tools.has(key)) { questions.delete(key); emit(id, 'answer') }
      }
      if (tools.size > 1500) tools.delete(tools.values().next().value)
    }
  }
  disposers.push(wb.conversations.on('requestUpdated', chunk))
  disposers.push(wb.on('wb:conversation:permission', value => {
    if (!sessions.has(value.conversationId) || value.permission?.category !== 'question' || !value.permission.id) return
    const key = `${value.conversationId}:${value.permission.id}`
    if (!questions.has(key)) { questions.add(key); emit(value.conversationId, 'question') }
  }))
  disposers.push(wb.on('wb.account.changed', () => {
    accountRevision++
    billing = { status: 'checking' }
    nextBillingAt = 0
  }))
  disposers.push(wb.on('wb:conversation:stateChange', value => {
    changeInfo({ id: value.conversationId, state: value.to })
  }))
  disposers.push(wb.on('wb:conversation:infoChange', value => changeInfo(value.info)))
  disposers.push(wb.on('wb:conversations:listChanged', value => {
    for (const v of value.added || []) changeInfo(v, true)
    for (const v of value.updated || []) changeInfo(v, true)
    for (const v of value.deleted || []) {
      const id = typeof v === 'string' ? v : v.id
      changedDuringList?.add(id)
      forget(id)
    }
  }))
  disposers.push(wb.on('wb:conversations:listProgress', value => {
    if (value.space === 'local') {
      for (const v of value.list?.items || []) if (!changedDuringList?.has(v.id)) info(v)
    }
  }))
  // Acquire the native collection feed, including tasks outside the selected chat.
  disposers.push(wb.conversations.onConversationChanged('*', () => {}))
  async function refresh(initial = false) {
    if (changedDuringList || stopped) return
    changedDuringList = new Set()
    try {
      const list = await wb.conversations.listScope('local', { page: 1, size: 100 })
      if (!stopped) {
        for (const value of list?.items || []) if (!changedDuringList.has(value.id)) info(value, initial)
      }
    } catch { /* A disconnected host will be retried. */ }
    finally { changedDuringList = undefined }
  }
  const timer = setInterval(() => {
    if (Date.now() - leaseAt > 18000) window.__closureCompanionBridge?.dispose()
    else void refresh()
  }, 10000)
  void refresh(true)
  window.__closureCompanionBridge = {
    version: 3, billingVersion: 1,
    snapshot() {
      leaseAt = Date.now()
      void refreshBilling()
      return { instance, sequence, accountRevision, billing, sessions: [...sessions.values()], events: events.slice() }
    },
    dispose() {
      stopped = true; clearInterval(timer)
      for (const off of disposers) if (typeof off === 'function') off()
      delete window.__closureCompanionBridge
    },
  }
  return true
})()
