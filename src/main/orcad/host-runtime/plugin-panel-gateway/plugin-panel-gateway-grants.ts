import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** How long a printed link may wait for its click: long enough to Cmd-click it, no longer. */
export const GATEWAY_LINK_TTL_MS = 2 * 60_000
/** How long an opened panel tab keeps working; reopening needs a fresh link. */
export const GATEWAY_SESSION_TTL_MS = 12 * 60 * 60_000
const MAX_PENDING_LINKS = 16
const MAX_SESSIONS = 32
export const GATEWAY_COOKIE_NAME = 'orca-plugin-panel'

export type GatewayPanelTarget = { pluginKey: string; panelId: string }

export type GatewaySession = GatewayPanelTarget & {
  /** Public, in the tab's URL; the cookie, not this, proves the holder. */
  pathId: string
  expiresAt: number
}

type StoredSession = GatewaySession & { secretDigest: Buffer }
type PendingLink = GatewayPanelTarget & { expiresAt: number }

const digest = (value: string): Buffer => createHash('sha256').update(value).digest()
const newSecret = (bytes: number): string => randomBytes(bytes).toString('base64url')

/**
 * Capabilities for the loopback panel gateway. Other accounts on a shared host reach 127.0.0.1
 * too, so a link is single-use and short-lived, and an opened tab is a path plus an HttpOnly
 * cookie scoped to that path. Only digests are kept, so a heap dump cannot replay a link.
 */
export class PluginPanelGatewayGrants {
  private readonly links = new Map<string, PendingLink>()
  private readonly sessions = new Map<string, StoredSession>()

  constructor(private readonly now: () => number = Date.now) {}

  mint(target: GatewayPanelTarget): { token: string; expiresAt: number } {
    this.sweep()
    while (this.links.size >= MAX_PENDING_LINKS) {
      deleteOldest(this.links)
    }
    const token = newSecret(32)
    const expiresAt = this.now() + GATEWAY_LINK_TTL_MS
    this.links.set(digest(token).toString('hex'), { ...target, expiresAt })
    return { token, expiresAt }
  }

  /** What a link would open, without spending it: the confirm page shows its provenance. */
  peek(token: string): GatewayPanelTarget | null {
    const link = this.links.get(digest(token).toString('hex'))
    return link && link.expiresAt > this.now()
      ? { pluginKey: link.pluginKey, panelId: link.panelId }
      : null
  }

  /** Spends the link whatever happens next; null when it is unknown, used or expired. */
  redeem(token: string): { session: GatewaySession; cookie: string } | null {
    const key = digest(token).toString('hex')
    const link = this.links.get(key)
    this.links.delete(key)
    if (!link || link.expiresAt <= this.now()) {
      return null
    }
    this.sweep()
    while (this.sessions.size >= MAX_SESSIONS) {
      deleteOldest(this.sessions)
    }
    const secret = newSecret(32)
    const session: StoredSession = {
      pluginKey: link.pluginKey,
      panelId: link.panelId,
      pathId: newSecret(16),
      expiresAt: this.now() + GATEWAY_SESSION_TTL_MS,
      secretDigest: digest(secret)
    }
    this.sessions.set(session.pathId, session)
    return { session: publicSession(session), cookie: sessionCookie(session.pathId, secret) }
  }

  /** The live session for this tab path, if the request carries that path's cookie. */
  resolve(pathId: string, cookieHeader: string | undefined): GatewaySession | null {
    const session = this.sessions.get(pathId)
    if (!session) {
      return null
    }
    if (session.expiresAt <= this.now()) {
      this.sessions.delete(pathId)
      return null
    }
    for (const value of readCookies(cookieHeader, GATEWAY_COOKIE_NAME)) {
      if (timingSafeEqual(digest(value), session.secretDigest)) {
        return publicSession(session)
      }
    }
    return null
  }

  /** Whether a tab path still has a live session (unexpired, not evicted or revoked). */
  has(pathId: string): boolean {
    const session = this.sessions.get(pathId)
    return session !== undefined && session.expiresAt > this.now()
  }

  revoke(pathId: string): boolean {
    return this.sessions.delete(pathId)
  }

  /** Paths whose sessions expired since the last sweep, so their panel sessions can close. */
  sweep(): string[] {
    const now = this.now()
    for (const [key, link] of this.links) {
      if (link.expiresAt <= now) {
        this.links.delete(key)
      }
    }
    const expired: string[] = []
    for (const [pathId, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.sessions.delete(pathId)
        expired.push(pathId)
      }
    }
    return expired
  }

  clear(): void {
    this.links.clear()
    this.sessions.clear()
  }
}

function deleteOldest(map: Map<string, unknown>): void {
  const oldest = map.keys().next()
  if (!oldest.done) {
    map.delete(oldest.value)
  }
}

function publicSession(session: StoredSession): GatewaySession {
  const { pluginKey, panelId, pathId, expiresAt } = session
  return { pluginKey, panelId, pathId, expiresAt }
}

export function gatewaySessionPath(pathId: string): string {
  return `/p/${pathId}/`
}

/** Path-scoped so it rides only this tab's requests, never another localhost page on the Mac. */
function sessionCookie(pathId: string, secret: string): string {
  return (
    `${GATEWAY_COOKIE_NAME}=${secret}; Path=${gatewaySessionPath(pathId)}; ` +
    `Max-Age=${Math.floor(GATEWAY_SESSION_TTL_MS / 1000)}; HttpOnly; SameSite=Strict`
  )
}

function readCookies(header: string | undefined, name: string): string[] {
  if (!header) {
    return []
  }
  const values: string[] = []
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      values.push(part.slice(eq + 1).trim())
    }
  }
  return values.slice(0, 8)
}
