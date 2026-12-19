import { createServer, request as httpRequest, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GATEWAY_LINK_TTL_MS, PluginPanelGatewayGrants } from './plugin-panel-gateway-grants'
import { createPluginPanelGatewayHandler, type GatewayPanelHost } from './plugin-panel-gateway-http'

type Reply = {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

let server: Server
let port: number
let now: number
let grants: PluginPanelGatewayGrants
let calls: { ownerKey: string; call: unknown }[]

const host: GatewayPanelHost = {
  describe: (pluginKey, panelId) => ({
    pluginKey,
    pluginName: 'Board <b>',
    pluginVersion: '1.0.0',
    panelTitle: panelId,
    host: 'box',
    serverVersion: '1.4.314+nq.3'
  }),
  statusItems: () => [{ text: '3 blocked' }],
  openPanel: async (_owner, _key, _panel) => ({
    html: '<!doctype html><html class="__ORCA_COLOR_SCHEME__"><body>panel</body></html>',
    sessionToken: 'S'.repeat(40)
  }),
  execute: async (ownerKey, call) => {
    calls.push({ ownerKey, call })
    return { ok: true, value: 'done' }
  },
  openPush: async () => () => {},
  revokeOwner: () => {}
}

function send(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: options.method ?? 'GET',
        headers: { host: `127.0.0.1:${port}`, ...options.headers }
      },
      (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
      }
    )
    req.on('error', reject)
    req.end(options.body)
  })
}

const origin = (): Record<string, string> => ({ origin: `http://127.0.0.1:${port}` })

async function openTab(): Promise<{ path: string; cookie: string }> {
  const { token } = grants.mint({ pluginKey: 'acme.board', panelId: 'main' })
  const reply = await send('/open', {
    method: 'POST',
    headers: { ...origin(), 'content-type': 'application/x-www-form-urlencoded' },
    body: `t=${token}`
  })
  expect(reply.status).toBe(303)
  const setCookie = String(reply.headers['set-cookie']?.[0])
  return { path: String(reply.headers.location), cookie: setCookie.split(';')[0] }
}

beforeEach(async () => {
  now = 1_000
  calls = []
  grants = new PluginPanelGatewayGrants(() => now)
  const handler = createPluginPanelGatewayHandler(grants, host)
  server = createServer((req, res) => void handler.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  port = typeof address === 'object' && address ? address.port : 0
})

afterEach(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('plugin panel gateway over HTTP', () => {
  it('refuses a non-loopback Host, as a DNS-rebinding page sends', async () => {
    const reply = await send('/open?t=x', { headers: { host: `evil.example:${port}` } })
    expect(reply.status).toBe(421)
  })

  it('spends a link once, only from a same-origin POST, never on GET', async () => {
    const { token } = grants.mint({ pluginKey: 'acme.board', panelId: 'main' })
    const page = await send(`/open?t=${token}`)
    expect(page.status).toBe(200)
    expect(page.body).toContain('Board &lt;b&gt;')
    expect(page.body).toContain('from box')
    const form = { 'content-type': 'application/x-www-form-urlencoded' }
    const crossSite = await send('/open', {
      method: 'POST',
      headers: { ...form, origin: 'http://evil.example' },
      body: `t=${token}`
    })
    expect(crossSite.status).toBe(403)
    const first = await send('/open', {
      method: 'POST',
      headers: { ...form, ...origin() },
      body: `t=${token}`
    })
    expect(first.status).toBe(303)
    const second = await send('/open', {
      method: 'POST',
      headers: { ...form, ...origin() },
      body: `t=${token}`
    })
    expect(second.status).toBe(410)
  })

  it('refuses an expired link', async () => {
    const { token } = grants.mint({ pluginKey: 'acme.board', panelId: 'main' })
    now += GATEWAY_LINK_TTL_MS
    const reply = await send('/open', {
      method: 'POST',
      headers: { ...origin(), 'content-type': 'application/x-www-form-urlencoded' },
      body: `t=${token}`
    })
    expect(reply.status).toBe(410)
  })

  it('opens a tab only with its own path cookie, in a sandboxed frame', async () => {
    const a = await openTab()
    const b = await openTab()
    expect((await send(a.path)).status).toBe(403)
    expect((await send(a.path, { headers: { cookie: b.cookie } })).status).toBe(403)
    const page = await send(a.path, { headers: { cookie: a.cookie } })
    expect(page.status).toBe(200)
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(page.body).toContain('sandbox="allow-scripts"')
    const frame = await send(`${a.path}frame?scheme=light`, { headers: { cookie: a.cookie } })
    expect(frame.status).toBe(200)
    expect(frame.headers['content-security-policy']).toContain('sandbox allow-scripts')
    expect(frame.headers['content-security-policy']).toContain("connect-src 'none'")
    expect(frame.body).toContain('class="light"')
  })

  it('relays calls with the server-held session, and only from its own page', async () => {
    const a = await openTab()
    await send(`${a.path}frame`, { headers: { cookie: a.cookie } })
    const body = JSON.stringify({ id: 7, method: 'storage.get', params: { key: 'k' } })
    const json = { 'content-type': 'application/json', cookie: a.cookie }
    expect(
      (await send(`${a.path}call`, { method: 'POST', headers: { ...json, ...origin() }, body }))
        .status
    ).toBe(403)
    expect(
      (
        await send(`${a.path}call`, {
          method: 'POST',
          headers: { ...json, 'x-orca-panel': '1', origin: 'http://evil.example' },
          body
        })
      ).status
    ).toBe(403)
    const reply = await send(`${a.path}call`, {
      method: 'POST',
      headers: { ...json, ...origin(), 'x-orca-panel': '1' },
      body
    })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toMatchObject({ kind: 'res', id: 7, result: 'done' })
    expect(calls).toHaveLength(1)
    expect(calls[0].call).toEqual({
      sessionToken: 'S'.repeat(40),
      action: 'storage.get',
      params: { key: 'k' }
    })
    expect(calls[0].ownerKey).toBe(`gateway:${a.path.split('/')[2]}`)
  })

  it('ends a closed tab for good', async () => {
    const a = await openTab()
    const close = await send(`${a.path}close`, {
      method: 'POST',
      headers: { cookie: a.cookie, ...origin(), 'x-orca-panel': '1' }
    })
    expect(close.status).toBe(204)
    expect((await send(a.path, { headers: { cookie: a.cookie } })).status).toBe(403)
  })
})
