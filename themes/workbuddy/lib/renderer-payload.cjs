const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')

async function buildPayload() {
  const source = path.join(__dirname, '../src')
  const [{ TOKENS }, stylesheet, controller] = await Promise.all([
    import('../src/palette.mjs'),
    fs.readFile(path.join(source, 'theme.css'), 'utf8'),
    fs.readFile(path.join(source, 'controller.mjs'), 'utf8'),
  ])
  const declarations = Object.entries(TOKENS).map(([name, value]) => `${name}:${value} !important;`).join('\n  ')
  const css = stylesheet.replace('__CLOSURE_WORKBUDDY_TOKENS__', declarations)
  const revision = createHash('sha256').update(css).update(controller).digest('hex').slice(0, 16)
  return `(() => {
    ${controller.replace('export function', 'function')}
    function install() {
      return mountTheme({ document, css: ${JSON.stringify(css)}, revision: ${JSON.stringify(revision)} }).snapshot()
    }
    if (!document.documentElement || !document.body) {
      document.addEventListener('DOMContentLoaded', install, { once: true })
      return { waitingForDocument: true }
    }
    return install()
  })()`
}

module.exports = { buildPayload }
