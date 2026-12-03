const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { buildPalette } = require('./palette.cjs')

async function buildPayload() {
  const [decorationCss, module, source, palette] = await Promise.all([
    fs.readFile(path.join(__dirname, 'decoration.css'), 'utf8'),
    fs.readFile(path.join(__dirname, 'decoration.mjs'), 'utf8'),
    fs.readFile(__filename, 'utf8'),
    buildPalette(),
  ])
  const css = palette.css + '\n' + decorationCss
  const revision = createHash('sha256').update(css).update(module).update(source).digest('hex').slice(0,16)
  return `(() => {
    if (location.protocol !== 'app:' || location.hostname !== '-') return null
    function install() {
    const KEY = '__closurePageDecoration'
    const revision = ${JSON.stringify(revision)}
    if (window[KEY]?.revision === revision) {
      window[KEY].restoreStyle()
      return window[KEY].snapshot()
    }
    window[KEY]?.dispose()
    ${module.replace('export function mountDecoration', 'function mountDecoration')}
    const style = document.createElement('style')
    style.id = 'closure-page-decoration-style'
    style.textContent = ${JSON.stringify(css)}
    const root = document.documentElement
    const partClasses = ['closure-decoration-titlebar','closure-decoration-workspace','closure-decoration-sidebar']
    const menuTrigger = '[id^="application-menu-trigger-"]'
    const titlebarSelector = 'header[data-app-shell-titlebar],header[data-app-shell-header-edge-scroll],header.app-header-tint'
    const workspaceSelector = 'main[data-app-shell-main-surface],main.main-surface,[data-settings-panel]'
    const sidebarSelector = '.app-shell-left-panel'
    const shellSelectors = [menuTrigger,titlebarSelector,workspaceSelector,sidebarSelector].join(',')
    const priorPending = root.getAttribute('data-closure-pending')
    let controller, elements, frame = null, disposed = false
    function restoreStyle() {
      if (!disposed && !style.isConnected) (document.head || root).appendChild(style)
    }
    restoreStyle()
    const active = (node) => !node.closest('[data-app-shell-active-page="false"]')
    function menuBar() {
      const trigger = [...document.querySelectorAll(menuTrigger)].find(node => active(node) && node.getClientRects().length)
      const frame = trigger?.closest('[data-app-shell-frame]')
      if (!frame) return null
      let bar = trigger.parentElement
      while (bar && bar.parentElement !== frame) bar = bar.parentElement
      // The menu row is a direct frame child; the frame also includes the tabs and main surface.
      return bar && bar !== frame && !bar.querySelector('main') ? bar : null
    }
    function locate() {
      const menu = menuBar()
      const titlebar = menu || (document.documentElement.getAttribute('data-codex-window-chrome') === 'application-menu' ? null :
        [...document.querySelectorAll(titlebarSelector)].find(active))
      const workspace = [...document.querySelectorAll(workspaceSelector)].find(active)
      const sidebar = [...document.querySelectorAll(sidebarSelector)].find(active)
      return [titlebar || null,workspace || null,sidebar || null]
    }
    function themeNeedsRestoring() {
      return controller && (root.getAttribute('data-closure-decoration') !== 'on' || root.getAttribute('data-theme') !== 'dark')
    }
    function refresh() {
      frame = null
      if (disposed) return
      restoreStyle()
      const next = locate()
      if (!controller && next[0]) controller = mountDecoration({ document,titlebar:next[0],workspace:next[1],sidebar:next[2] })
      const changed = !elements || next.some((element,index) => element !== elements[index])
      const missingClass = next.some((element,index) => element && !element.classList.contains(partClasses[index]))
      if (changed || missingClass) {
        controller?.setElements({ titlebar:next[0],workspace:next[1],sidebar:next[2] })
      }
      if (changed) {
        classObserver.disconnect()
        for (const element of next) {
          if (element) classObserver.observe(element,{attributes:true,attributeFilter:['class']})
        }
        elements = next
      }
      root.removeAttribute('data-closure-pending')
      if (themeNeedsRestoring()) controller.setEnabled(true)
    }
    function scheduleRefresh() {
      if (!disposed && frame === null) frame = requestAnimationFrame(refresh)
    }
    const shellObserver = new MutationObserver(records => {
      if (frame !== null) return
      if (!style.isConnected || elements?.some(element => element && !element.isConnected) || records.some(record =>
        record.type === 'attributes' || Array.from(record.addedNodes).some(node =>
          node.nodeType === Node.ELEMENT_NODE && (node.matches(shellSelectors) || node.querySelector(shellSelectors))))) {
        scheduleRefresh()
      }
    })
    shellObserver.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['data-app-shell-active-page','data-codex-window-chrome','data-settings-panel','data-app-shell-main-surface','data-app-shell-titlebar','data-app-shell-header-edge-scroll']})
    const classObserver = new MutationObserver(() => {
      if (elements?.some((element,index) => element && !element.classList.contains(partClasses[index]))) scheduleRefresh()
    })
    const themeObserver = new MutationObserver(() => {
      if (themeNeedsRestoring()) scheduleRefresh()
    })
    themeObserver.observe(root,{attributes:true,attributeFilter:['data-theme','data-closure-decoration']})
    const state = {
      revision,
      restoreStyle,
      snapshot:() => ({ revision,installed:style.isConnected,shellReady:!!(controller && elements?.[0]),
        parts:elements ? { titlebar:!!elements[0],workspace:!!elements[1],sidebar:!!elements[2] } : null }),
      dispose() {
        if (disposed) return
        disposed = true
        shellObserver.disconnect()
        classObserver.disconnect()
        themeObserver.disconnect()
        if (frame !== null) cancelAnimationFrame(frame)
        controller?.dispose()
        style.remove()
        if (priorPending === null) root.removeAttribute('data-closure-pending')
        else root.setAttribute('data-closure-pending',priorPending)
        if (window[KEY] === state) delete window[KEY]
      },
    }
    window[KEY] = state
    refresh()
    return state.snapshot()
    }
    if (!document.documentElement) {
      document.addEventListener('DOMContentLoaded',install,{once:true})
      return {installed:false,shellReady:false,waitingForDocument:true}
    }
    return install()
  })()`
}

module.exports = { buildPayload }
