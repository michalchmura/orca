import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PluginPanelGatewayGrants } from './plugin-panel-gateway-grants'
import type { GatewayPanelHost } from './plugin-panel-gateway-http'
import { isSameOriginPost, readBody, send, sendPage } from './plugin-panel-gateway-http-io'
import { buildMessagePage, buildOpenPage, openPageCsp } from './plugin-panel-gateway-pages'

const FORM_MAX_BYTES = 1024

/** `/open`: GET shows where the link leads without spending it; a same-origin POST spends it
 *  and sets the tab's cookie. */
export async function handleGatewayOpen(
  grants: PluginPanelGatewayGrants,
  host: Pick<GatewayPanelHost, 'describe'>,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  nonce: string
): Promise<void> {
  const gone = (): void =>
    sendPage(
      response,
      410,
      buildMessagePage(
        nonce,
        'Link expired',
        'This link was already used or has expired. Run orca plugin open on the server again.'
      ),
      openPageCsp(nonce)
    )
  if (request.method === 'GET') {
    const token = url.searchParams.get('t') ?? ''
    const target = token ? grants.peek(token) : null
    const provenance = target ? host.describe(target.pluginKey, target.panelId) : null
    if (!provenance) {
      gone()
      return
    }
    sendPage(response, 200, buildOpenPage(nonce, token, provenance), openPageCsp(nonce))
    return
  }
  if (request.method !== 'POST') {
    send(response, 405, 'method not allowed', { Allow: 'GET, POST' })
    return
  }
  if (!isSameOriginPost(request)) {
    send(response, 403, 'forbidden')
    return
  }
  const body = await readBody(request, FORM_MAX_BYTES)
  const token = body === null ? '' : (new URLSearchParams(body).get('t') ?? '')
  const redeemed = token ? grants.redeem(token) : null
  if (!redeemed) {
    gone()
    return
  }
  send(response, 303, '', {
    Location: `/p/${redeemed.session.pathId}/`,
    'Set-Cookie': redeemed.cookie
  })
}
