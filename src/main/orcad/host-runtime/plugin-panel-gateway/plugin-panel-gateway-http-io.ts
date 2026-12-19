import type { IncomingMessage, ServerResponse } from 'node:http'
import { isPluginJsonObject } from '../../../../shared/plugins/manifest/plugin-json-object'

/** Loopback names only, any port: the Mac reaches the gateway through a forward on its own port. */
export function isLoopbackHostHeader(host: string | undefined): boolean {
  if (!host) {
    return false
  }
  const match = /^(127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i.exec(host)
  return match !== null && (match[2] === undefined || Number(match[2]) <= 65_535)
}

/** A state-changing request must come from this gateway's own page on the same origin. */
export function isSameOriginPost(request: IncomingMessage): boolean {
  const origin = request.headers.origin
  const site = request.headers['sec-fetch-site']
  return (
    typeof origin === 'string' &&
    origin === `http://${request.headers.host}` &&
    (site === undefined || site === 'same-origin')
  )
}

export const BASE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  // Why same-origin, not no-referrer: no-referrer makes a browser send `Origin: null` on our own POSTs.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin'
}

export function send(
  response: ServerResponse,
  status: number,
  body: string,
  headers: Record<string, string> = {}
): void {
  if (response.headersSent || response.destroyed) {
    return
  }
  response.writeHead(status, {
    ...BASE_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    ...headers,
    'Content-Length': String(Buffer.byteLength(body))
  })
  response.end(body)
}

export function sendPage(
  response: ServerResponse,
  status: number,
  html: string,
  csp: string,
  extra: Record<string, string> = {}
): void {
  send(response, status, html, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': csp,
    'X-Frame-Options': 'DENY',
    ...extra
  })
}

export function readBody(request: IncomingMessage, maxBytes: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    const finish = (value: string | null): void => {
      if (!done) {
        done = true
        resolve(value)
      }
    }
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        finish(null)
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => finish(Buffer.concat(chunks).toString('utf8')))
    request.on('error', () => finish(null))
  })
}

export type GatewayCall = { id?: unknown; method?: unknown; params?: unknown }

export function parseCall(body: string | null): GatewayCall | null {
  if (body === null) {
    return null
  }
  try {
    const value: unknown = JSON.parse(body)
    return isPluginJsonObject(value)
      ? { id: value.id, method: value.method, params: value.params }
      : null
  } catch {
    return null
  }
}
