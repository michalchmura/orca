import { FRAME_EVENTS } from '../../../../shared/plugins/frames/plugin-frame-bridge'
import { PLUGIN_PROTOCOL_VERSION } from '../../../../shared/plugins/frames/plugin-protocol'
import { PLUGIN_HOST_API_MAJOR } from '../../../../shared/plugins/workers/plugin-host-api-major'
import {
  pluginFrameMethodsFor,
  pluginHostApiMinorFor
} from '../../../../shared/plugins/workers/plugin-host-api'

/** Who the page says it comes from; fixed by the server, never by the plugin. */
export type GatewayProvenance = {
  pluginKey: string
  pluginName: string
  pluginVersion: string
  panelTitle: string
  host: string
  serverVersion: string
}

export type GatewayStatusItem = { text: string; tooltip?: string }

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function hostPageCsp(nonce: string): string {
  return (
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; ` +
    "frame-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; " +
    "form-action 'none'; frame-ancestors 'none'"
  )
}

export function openPageCsp(nonce: string): string {
  return (
    `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; ` +
    "base-uri 'none'; frame-ancestors 'none'"
  )
}

const STYLE = `
:root{color-scheme:light dark;font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
body{margin:0;display:flex;flex-direction:column;height:100vh;background:Canvas;color:CanvasText}
.bar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:6px 12px;border-bottom:1px solid color-mix(in srgb,CanvasText 18%,transparent)}
.who{font-weight:600}.src{opacity:.75}.items{display:flex;gap:8px;flex-wrap:wrap;margin-left:auto}
.item{padding:1px 8px;border:1px solid color-mix(in srgb,CanvasText 18%,transparent);border-radius:6px}
button{font:inherit;padding:2px 10px}iframe{flex:1;border:0;width:100%}
main{max-width:34rem;margin:15vh auto;padding:0 16px}`

function provenanceLine(p: GatewayProvenance): string {
  return (
    `<span class="who">${escapeHtml(p.pluginName)} ${escapeHtml(p.pluginVersion)} · ` +
    `${escapeHtml(p.panelTitle)}</span><span class="src">from ${escapeHtml(p.host)} ` +
    `(orca-server ${escapeHtml(p.serverVersion)}), plugin ${escapeHtml(p.pluginKey)}</span>`
  )
}

/** A GET never spends the link, so link previews and prefetchers cannot use it up. */
export function buildOpenPage(nonce: string, token: string, p: GatewayProvenance): string {
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<title>Open ${escapeHtml(p.pluginName)} from ${escapeHtml(p.host)}</title>` +
    `<style nonce="${nonce}">${STYLE}</style></head><body><main>` +
    `<p>${provenanceLine(p)}</p>` +
    `<p>The panel runs in this browser tab, in a sandbox with no access to this computer's ` +
    `files. What it does, it does on ${escapeHtml(p.host)} with that plugin's permissions.</p>` +
    `<form method="post" action="/open"><input type="hidden" name="t" value="${escapeHtml(token)}">` +
    `<button type="submit">Open panel</button></form></main></body></html>`
  )
}

export function buildMessagePage(nonce: string, title: string, message: string): string {
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
    `<style nonce="${nonce}">${STYLE}</style></head><body><main><p>${escapeHtml(message)}</p>` +
    `</main></body></html>`
  )
}

/** The hello a srcdoc-style frame gets: iframe methods only, never the user-gesture ones. */
export function gatewayHello(): {
  protocol: typeof PLUGIN_PROTOCOL_VERSION
  surface: 'panel'
  api: { major: number; minor: number }
  methods: string[]
} {
  const methods = pluginFrameMethodsFor('panel', false)
  return {
    protocol: PLUGIN_PROTOCOL_VERSION,
    surface: 'panel',
    api: { major: PLUGIN_HOST_API_MAJOR, minor: pluginHostApiMinorFor(methods) },
    methods
  }
}

// Relays the frame's envelopes to the server; the frame window is the only sender it trusts.
const HOST_SCRIPT = `(function (C) {
  var frame = document.getElementById('panel')
  var scheme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  var source = null
  function post(m) { if (frame.contentWindow) frame.contentWindow.postMessage(m, '*') }
  function fail(id, message) {
    post({ orca: C.protocol, kind: 'res', id: id, error: { code: 'unavailable', message: message, retryable: true } })
  }
  function events() {
    if (source) return
    source = new EventSource('events')
    source.onmessage = function (e) { try { post(JSON.parse(e.data)) } catch (_) {} }
  }
  window.addEventListener('message', function (e) {
    if (e.source !== frame.contentWindow) return
    var m = e.data
    if (!m || m.orca !== C.protocol) return
    if (m.kind === 'evt' && m.event === C.ready) {
      var hello = Object.assign({}, C.hello, { theme: { colorScheme: scheme, tokens: '' }, locale: navigator.language })
      post({ orca: C.protocol, kind: 'evt', event: C.helloEvent, payload: hello })
      events()
    } else if (m.kind === 'req' && typeof m.id === 'number') {
      var body
      try { body = JSON.stringify({ id: m.id, method: String(m.method), params: m.params }) } catch (_) { return fail(m.id, 'unserializable params') }
      fetch('call', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-orca-panel': '1' }, body: body })
        .then(function (r) { return r.json() })
        .then(post, function () { fail(m.id, 'the server did not answer') })
    }
  })
  document.getElementById('close').addEventListener('click', function () {
    fetch('close', { method: 'POST', credentials: 'same-origin', headers: { 'x-orca-panel': '1' } }).finally(function () {
      if (source) source.close()
      frame.remove()
      document.getElementById('closed').hidden = false
    })
  })
  frame.src = 'frame?scheme=' + scheme
})`

export function buildHostPage(
  nonce: string,
  p: GatewayProvenance,
  statusItems: readonly GatewayStatusItem[]
): string {
  const config = JSON.stringify({
    protocol: PLUGIN_PROTOCOL_VERSION,
    ready: FRAME_EVENTS.ready,
    helloEvent: FRAME_EVENTS.hello,
    hello: gatewayHello()
  }).replaceAll('<', '\\u003c')
  const items = statusItems
    .map(
      (item) =>
        `<span class="item"${item.tooltip ? ` title="${escapeHtml(item.tooltip)}"` : ''}>` +
        `${escapeHtml(item.text)}</span>`
    )
    .join('')
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<title>${escapeHtml(p.panelTitle)} · ${escapeHtml(p.host)}</title>` +
    `<style nonce="${nonce}">${STYLE}</style></head><body>` +
    `<div class="bar">${provenanceLine(p)}` +
    `<span class="items" aria-label="Status items (read-only)">${items}</span>` +
    `<button id="close" type="button">Close session</button></div>` +
    `<p id="closed" hidden>Session closed. Run orca plugin open on ${escapeHtml(p.host)} for a new link.</p>` +
    `<iframe id="panel" title="${escapeHtml(p.panelTitle)}" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>` +
    `<script nonce="${nonce}">${HOST_SCRIPT}(${config})</script></body></html>`
  )
}
