import type { PluginHostCallOutcome } from '../../../../shared/plugins/frames/plugin-protocol'

/** One paired server's frame in one window. Its calls and pushes go to that server only. */
export type PluginPairedFrameRoute = {
  ownerKey: string
  call(action: string, params: unknown): Promise<PluginHostCallOutcome>
  openPush(deliver: (push: unknown) => void): void
  closePush(): void
}

/**
 * Session tokens of paired servers' frames. They are minted apart from this Orca's own plugin
 * sessions, so a token is either a server's frame or a local one, never both: a server's frame
 * cannot reach the plugin host here.
 */
const routes = new Map<string, PluginPairedFrameRoute>()

export function registerPairedFrameRoute(token: string, route: PluginPairedFrameRoute): void {
  routes.set(token, route)
}

export function removePairedFrameRoute(token: string): void {
  routes.delete(token)
}

export function pairedFrameRoute(ownerKey: string, input: unknown): PluginPairedFrameRoute | null {
  const token =
    typeof input === 'object' && input !== null && 'sessionToken' in input
      ? input.sessionToken
      : null
  const route = typeof token === 'string' ? routes.get(token) : undefined
  return route?.ownerKey === ownerKey ? route : null
}
