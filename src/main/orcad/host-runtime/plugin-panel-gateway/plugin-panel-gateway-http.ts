import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  BASE_HEADERS,
  isLoopbackHostHeader,
  isSameOriginPost,
  parseCall,
  readBody,
  send,
  sendPage
} from './plugin-panel-gateway-http-io'
import { handleGatewayOpen } from './plugin-panel-gateway-open'
import type { PluginFrameEntry } from '../../../../shared/plugins/frames/plugin-frame-bridge'
import {
  PLUGIN_PANEL_CSP,
  PANEL_SHELL_COLOR_SCHEME_PLACEHOLDER,
  PANEL_SHELL_TOKENS_PLACEHOLDER
} from '../../../../shared/plugins/frames/plugin-panel-shell'
import {
  pluginError,
  pluginFailure,
  pluginOutcomeResponse,
  type PluginHostCallOutcome
} from '../../../../shared/plugins/frames/plugin-protocol'
import { PANEL_MESSAGE_MAX_BYTES } from '../../../../shared/plugins/frames/plugin-frame-bridge'
import type { PluginPanelGatewayGrants, GatewaySession } from './plugin-panel-gateway-grants'
import {
  buildHostPage,
  buildMessagePage,
  hostPageCsp,
  openPageCsp,
  type GatewayProvenance,
  type GatewayStatusItem
} from './plugin-panel-gateway-pages'

export type GatewayPanelHost = {
  /** Null when the plugin or panel is gone, disabled or no longer approved. */
  describe(pluginKey: string, panelId: string): GatewayProvenance | null
  statusItems(pluginKey: string): GatewayStatusItem[]
  openPanel(ownerKey: string, pluginKey: string, panelId: string): Promise<PluginFrameEntry | null>
  execute(ownerKey: string, call: unknown): Promise<PluginHostCallOutcome>
  /** Opens the session's push channel; null when the session is gone. */
  openPush(
    ownerKey: string,
    sessionToken: string,
    deliver: (push: unknown) => void
  ): Promise<(() => void) | null>
  revokeOwner(ownerKey: string): void
}

const PATH_ID = /^[A-Za-z0-9_-]{16,64}$/

export function gatewayOwnerKey(pathId: string): string {
  return `gateway:${pathId}`
}

type LiveTab = { sessionToken: string | null; pushes: Set<() => void> }

export type PluginPanelGatewayHandler = {
  handle(request: IncomingMessage, response: ServerResponse): Promise<void>
  /** Ends the panel sessions and pushes of tabs whose grant expired, was evicted or revoked. */
  pruneTabs(): void
  closeAll(): void
}

export function createPluginPanelGatewayHandler(
  grants: PluginPanelGatewayGrants,
  host: GatewayPanelHost
): PluginPanelGatewayHandler {
  const tabs = new Map<string, LiveTab>()

  const closeTab = (pathId: string): void => {
    const tab = tabs.get(pathId)
    tabs.delete(pathId)
    tab?.pushes.forEach((stop) => stop())
    host.revokeOwner(gatewayOwnerKey(pathId))
  }

  // Lazily, on each request and link: a fixed-cadence sweep would wake an idle server for nothing.
  const pruneTabs = (): void => {
    grants.sweep()
    for (const pathId of tabs.keys()) {
      if (!grants.has(pathId)) {
        closeTab(pathId)
      }
    }
  }

  const tabFor = (pathId: string): LiveTab => {
    let tab = tabs.get(pathId)
    if (!tab) {
      tab = { sessionToken: null, pushes: new Set() }
      tabs.set(pathId, tab)
    }
    return tab
  }

  const handleTab = async (
    request: IncomingMessage,
    response: ServerResponse,
    session: GatewaySession,
    action: string,
    url: URL,
    nonce: string
  ): Promise<void> => {
    const ownerKey = gatewayOwnerKey(session.pathId)
    if (action === '' && request.method === 'GET') {
      const provenance = host.describe(session.pluginKey, session.panelId)
      if (!provenance) {
        send(response, 404, 'this panel is no longer available on the server')
        return
      }
      sendPage(
        response,
        200,
        buildHostPage(nonce, provenance, host.statusItems(session.pluginKey)),
        hostPageCsp(nonce)
      )
      return
    }
    if (action === 'frame' && request.method === 'GET') {
      // A reload starts a fresh panel session; the old one's calls and pushes stop.
      closeTab(session.pathId)
      const entry = await host.openPanel(ownerKey, session.pluginKey, session.panelId)
      if (!entry || entry.ui === 'components' || !entry.html) {
        send(response, 404, 'this panel cannot be shown outside the Orca desktop app')
        return
      }
      tabFor(session.pathId).sessionToken = entry.sessionToken
      const scheme = url.searchParams.get('scheme') === 'light' ? 'light' : 'dark'
      const html = entry.html
        .replace(PANEL_SHELL_COLOR_SCHEME_PLACEHOLDER, scheme)
        .replace(PANEL_SHELL_TOKENS_PLACEHOLDER, '')
      send(response, 200, html, {
        'Content-Type': 'text/html; charset=utf-8',
        // Why a header too: it opaques the frame's origin even if the iframe attribute is lost.
        'Content-Security-Policy': `${PLUGIN_PANEL_CSP}; sandbox allow-scripts; frame-ancestors 'self'`
      })
      return
    }
    if (action === 'call' && request.method === 'POST') {
      if (!isSameOriginPost(request) || request.headers['x-orca-panel'] !== '1') {
        send(response, 403, 'forbidden')
        return
      }
      const body = await readBody(request, PANEL_MESSAGE_MAX_BYTES + 1024)
      const parsed = parseCall(body)
      const id = typeof parsed?.id === 'number' && Number.isSafeInteger(parsed.id) ? parsed.id : -1
      const sessionToken = tabs.get(session.pathId)?.sessionToken
      const reply =
        !parsed || id < 0 || typeof parsed.method !== 'string'
          ? pluginFailure(Math.max(id, 0), pluginError('invalid_request', 'malformed call'))
          : !sessionToken
            ? pluginFailure(id, pluginError('unavailable', 'panel session is not ready'))
            : pluginOutcomeResponse(
                id,
                await host.execute(ownerKey, {
                  sessionToken,
                  action: parsed.method,
                  ...(parsed.params === undefined ? {} : { params: parsed.params })
                })
              )
      send(response, 200, JSON.stringify(reply), {
        'Content-Type': 'application/json; charset=utf-8'
      })
      return
    }
    if (action === 'events' && request.method === 'GET') {
      const tab = tabs.get(session.pathId)
      const sessionToken = tab?.sessionToken
      const stop =
        tab && sessionToken
          ? await host.openPush(ownerKey, sessionToken, (push) => {
              response.write(`data: ${JSON.stringify(push)}\n\n`)
            })
          : null
      if (!tab || !stop) {
        send(response, 404, 'panel session is not ready')
        return
      }
      response.writeHead(200, {
        ...BASE_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        Connection: 'keep-alive'
      })
      response.write(': open\n\n')
      const end = (): void => {
        tab.pushes.delete(end)
        stop()
        response.end()
      }
      tab.pushes.add(end)
      request.on('close', end)
      return
    }
    if (action === 'close' && request.method === 'POST') {
      if (!isSameOriginPost(request) || request.headers['x-orca-panel'] !== '1') {
        send(response, 403, 'forbidden')
        return
      }
      closeTab(session.pathId)
      grants.revoke(session.pathId)
      send(response, 204, '')
      return
    }
    send(response, 404, 'not found')
  }

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    pruneTabs()
    // Why: a DNS-rebinding page names its own host; only loopback names reach a real forward.
    if (!isLoopbackHostHeader(request.headers.host)) {
      send(response, 421, 'misdirected request')
      return
    }
    let url: URL
    try {
      url = new URL(request.url ?? '/', 'http://gateway.invalid')
    } catch {
      send(response, 400, 'bad request')
      return
    }
    const nonce = randomBytes(16).toString('base64')
    if (url.pathname === '/open') {
      await handleGatewayOpen(grants, host, request, response, url, nonce)
      return
    }
    const match = /^\/p\/([^/]+)\/([a-z]*)$/.exec(url.pathname)
    if (!match || !PATH_ID.test(match[1])) {
      send(response, 404, 'not found')
      return
    }
    const session = grants.resolve(match[1], request.headers.cookie)
    if (!session) {
      sendPage(
        response,
        403,
        buildMessagePage(
          nonce,
          'Session ended',
          'This panel session ended or belongs to another browser. Run orca plugin open on the server for a new link.'
        ),
        openPageCsp(nonce)
      )
      return
    }
    await handleTab(request, response, session, match[2], url, nonce)
  }

  return {
    handle: (request, response) =>
      handle(request, response).catch((error: unknown) => {
        console.warn('[plugin-gateway] request failed:', error)
        send(response, 500, 'gateway error')
      }),
    pruneTabs,
    closeAll: () => {
      for (const pathId of tabs.keys()) {
        closeTab(pathId)
      }
    }
  }
}
