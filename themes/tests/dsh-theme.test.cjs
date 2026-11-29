const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setImmediate: settle } = require('node:timers/promises')
const root = path.resolve(__dirname, '../dsh')
const theme = import('../dsh/src/theme.mjs')

function themeHost() {
  const themes = new Map([['system', {}], ['dark', {}], ['light', {}]])
  const listeners = new Set()
  let preference = 'light'
  const snapshot = () => ({ preference, active: themes.get(preference), themes: [...themes].map(([id, value]) => ({ id, ...value })) })
  const publish = () => { for (const listener of listeners) listener(snapshot()) }
  const ctx = {
    theme: {
      getTheme: snapshot,
      setTheme(id) { assert.ok(themes.has(id)); preference = id; publish() },
      register(definition) {
        assert.ok(!themes.has(definition.id)); themes.set(definition.id, definition); publish()
        return () => { themes.delete(definition.id); publish() }
      },
    },
    on(name, fn) { assert.equal(name, 'theme/change'); listeners.add(fn); return () => listeners.delete(fn) },
    themes, listeners,
  }
  return ctx
}

test('the DSH theme uses the Codex palette and restores the original preference', async () => {
  const ctx = themeHost()
  const { applyAppearance } = await theme
  const dispose = applyAppearance(ctx)
  assert.equal(ctx.theme.getTheme().preference, 'closure-companion-dsh-theme')
  const active = ctx.theme.getTheme().active
  const codex = JSON.parse(fs.readFileSync(path.resolve(root, '../codex/palette/closure-dark.txt'), 'utf8').slice('codex-theme-v1:'.length)).theme
  assert.equal(active.colorScheme, 'dark')
  assert.equal(active.tokens['--dsw-alias-bg-base'], codex.surface)
  assert.equal(active.tokens['--dsw-alias-label-primary'], codex.ink)
  assert.equal(active.tokens['--dsw-alias-link'], codex.accent)
  assert.equal(active.tokens['--dsw-alias-file-diff-added-marker'], codex.semanticColors.diffAdded)
  dispose()
  assert.equal(ctx.theme.getTheme().preference, 'light')
  assert.equal(ctx.themes.size, 3)
  assert.equal(ctx.listeners.size, 0)
})

test('late host preference hydration cannot drop the theme, and the latest preference is restored', async () => {
  const ctx = themeHost()
  const { applyAppearance } = await theme
  const dispose = applyAppearance(ctx)
  ctx.theme.setTheme('system')
  await settle()
  assert.equal(ctx.theme.getTheme().preference, 'closure-companion-dsh-theme')
  dispose()
  assert.equal(ctx.theme.getTheme().preference, 'system')
})

test('disposing the theme cancels a pending reapply', async () => {
  const ctx = themeHost()
  const { applyAppearance } = await theme
  const dispose = applyAppearance(ctx)
  ctx.theme.setTheme('dark')
  dispose()
  await settle()
  assert.equal(ctx.theme.getTheme().preference, 'dark')
  assert.equal(ctx.themes.has('closure-companion-dsh-theme'), false)
})
