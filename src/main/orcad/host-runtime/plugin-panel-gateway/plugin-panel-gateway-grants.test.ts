import { describe, expect, it } from 'vitest'
import {
  GATEWAY_LINK_TTL_MS,
  GATEWAY_SESSION_TTL_MS,
  PluginPanelGatewayGrants
} from './plugin-panel-gateway-grants'

const target = { pluginKey: 'acme.board', panelId: 'main' }

function cookieValue(setCookie: string): string {
  return setCookie.split(';')[0]
}

describe('PluginPanelGatewayGrants', () => {
  it('spends a link on its first redeem, and peeking never spends it', () => {
    const grants = new PluginPanelGatewayGrants()
    const { token } = grants.mint(target)
    expect(grants.peek(token)).toEqual(target)
    expect(grants.peek(token)).toEqual(target)
    expect(grants.redeem(token)).not.toBeNull()
    expect(grants.redeem(token)).toBeNull()
    expect(grants.peek(token)).toBeNull()
  })

  it('refuses an expired link and an expired session', () => {
    let now = 1_000
    const grants = new PluginPanelGatewayGrants(() => now)
    const stale = grants.mint(target).token
    now += GATEWAY_LINK_TTL_MS
    expect(grants.peek(stale)).toBeNull()
    expect(grants.redeem(stale)).toBeNull()

    const redeemed = grants.redeem(grants.mint(target).token)!
    const cookie = cookieValue(redeemed.cookie)
    expect(grants.resolve(redeemed.session.pathId, cookie)).not.toBeNull()
    now += GATEWAY_SESSION_TTL_MS
    expect(grants.resolve(redeemed.session.pathId, cookie)).toBeNull()
    expect(grants.has(redeemed.session.pathId)).toBe(false)
  })

  it('scopes the cookie to its own tab path, HttpOnly and SameSite=Strict', () => {
    const grants = new PluginPanelGatewayGrants()
    const a = grants.redeem(grants.mint(target).token)!
    const b = grants.redeem(grants.mint(target).token)!
    const attributes = a.cookie.split(';').map((part) => part.trim())
    expect(attributes).toContain(`Path=/p/${a.session.pathId}/`)
    expect(attributes).toContain('HttpOnly')
    expect(attributes).toContain('SameSite=Strict')
    expect(attributes.some((part) => part.startsWith('Domain='))).toBe(false)

    expect(grants.resolve(a.session.pathId, cookieValue(a.cookie))).not.toBeNull()
    // Another tab's cookie, no cookie, or a guessed one never opens this path.
    expect(grants.resolve(a.session.pathId, cookieValue(b.cookie))).toBeNull()
    expect(grants.resolve(a.session.pathId, undefined)).toBeNull()
    expect(grants.resolve(a.session.pathId, 'orca-plugin-panel=guess')).toBeNull()
    expect(grants.resolve(b.session.pathId, `other=1; ${cookieValue(b.cookie)}`)).not.toBeNull()
  })

  it('revokes a tab for good', () => {
    const grants = new PluginPanelGatewayGrants()
    const a = grants.redeem(grants.mint(target).token)!
    expect(grants.revoke(a.session.pathId)).toBe(true)
    expect(grants.resolve(a.session.pathId, cookieValue(a.cookie))).toBeNull()
  })
})
