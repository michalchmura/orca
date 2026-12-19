import { createServer, type Server } from 'node:http'
import { hostname } from 'node:os'
import { FRAME_EVENTS } from '../../../../shared/plugins/frames/plugin-frame-bridge'
import { pluginEvent } from '../../../../shared/plugins/frames/plugin-protocol'
import type { PluginService } from '../../../plugins/plugin-service'
import type { PluginViewOpenResult } from '../../../../shared/plugins/view/plugin-view-replies'
import type { PluginViewDesktop } from '../../../plugins/view/plugin-view-desktop'
import { PluginPanelGatewayGrants } from './plugin-panel-gateway-grants'
import {
  createPluginPanelGatewayHandler,
  type GatewayPanelHost,
  type PluginPanelGatewayHandler
} from './plugin-panel-gateway-http'

type GatewayDeps = {
  service: PluginService
  serverVersion: string
  /** Defaults to an ephemeral port; set ORCA_PLUGIN_GATEWAY_PORT to pin one. */
  port?: number
  host?: string
}

/** The gateway's view of the plugin service: approved html panels only, never a desktop origin. */
export function pluginServiceGatewayHost(
  service: PluginService,
  serverVersion: string,
  hostLabel: string
): GatewayPanelHost {
  const panelOf = (pluginKey: string, panelId: string) => {
    const plugin = service.findApprovedPlugin(pluginKey)
    const panel = plugin?.manifest.contributes.panels.find((entry) => entry.id === panelId)
    return plugin && panel && panel.ui !== 'components' ? { plugin, panel } : null
  }
  return {
    describe: (pluginKey, panelId) => {
      const found = panelOf(pluginKey, panelId)
      return found
        ? {
            pluginKey,
            pluginName: found.plugin.manifest.name ?? pluginKey,
            pluginVersion: found.plugin.manifest.version ?? '',
            panelTitle: found.panel.title ?? panelId,
            host: hostLabel,
            serverVersion
          }
        : null
    },
    statusItems: (pluginKey) => {
      const plugin = service.findApprovedPlugin(pluginKey)
      const overrides = service.options.statusBar?.snapshot()[pluginKey] ?? {}
      return (plugin?.manifest.contributes.statusBarItems ?? []).flatMap((item) => {
        const merged = { ...item, ...overrides[item.id] }
        return merged.text && merged.visible !== false
          ? [{ text: merged.text, ...(merged.tooltip ? { tooltip: merged.tooltip } : {}) }]
          : []
      })
    },
    openPanel: (ownerKey, pluginKey, panelId) =>
      panelOf(pluginKey, panelId)
        ? service.panels.open(ownerKey, pluginKey, panelId)
        : Promise.resolve(null),
    // No origin: a gateway call is never the desktop's own window, so gesture methods refuse.
    execute: (ownerKey, call) => service.panels.execute(ownerKey, call),
    openPush: async (ownerKey, sessionToken, deliver) => {
      const session = service.panels.sessionCaller(ownerKey, sessionToken)
      if (!session) {
        return null
      }
      return service.panelBridge.open(session.caller, session.pluginKey, (push) =>
        deliver(pluginEvent(FRAME_EVENTS.push, push))
      )
    },
    revokeOwner: (ownerKey) => service.panels.revokeOwner(ownerKey)
  }
}

export type OrcadPluginPanelGateway = {
  /** A single-use link to one panel; starts the loopback listener on first use. */
  link(pluginKey: string, panelId: string): Promise<{ url: string; expiresAt: number }>
  view: PluginViewDesktop
  dispose(): Promise<void>
}

/** Serves a server-hosted plugin's panel to a browser tab on a paired desktop, through the
 *  desktop's forward of this loopback port (plugin-panel-gateway-http.ts has the rules). */
export function createOrcadPluginPanelGateway(deps: GatewayDeps): OrcadPluginPanelGateway {
  const hostLabel = hostname()
  const grants = new PluginPanelGatewayGrants()
  const host = pluginServiceGatewayHost(deps.service, deps.serverVersion, hostLabel)
  const handler: PluginPanelGatewayHandler = createPluginPanelGatewayHandler(grants, host)
  let listening: Promise<{ server: Server; port: number }> | null = null

  const listen = (): Promise<{ server: Server; port: number }> => {
    listening ??= new Promise((resolve, reject) => {
      const server = createServer((request, response) => void handler.handle(request, response))
      server.on('error', (error) => {
        listening = null
        reject(error)
      })
      const envPort = Number(process.env.ORCA_PLUGIN_GATEWAY_PORT)
      const port = deps.port ?? (Number.isInteger(envPort) && envPort > 0 ? envPort : 0)
      server.listen({ host: deps.host ?? '127.0.0.1', port }, () => {
        const address = server.address()
        resolve({ server, port: typeof address === 'object' && address ? address.port : port })
      })
    })
    return listening
  }

  const link = async (
    pluginKey: string,
    panelId: string
  ): Promise<{ url: string; expiresAt: number }> => {
    const { port } = await listen()
    handler.pruneTabs()
    const { token, expiresAt } = grants.mint({ pluginKey, panelId })
    return { url: `http://127.0.0.1:${port}/open?t=${token}`, expiresAt }
  }

  const desktopOnly = (): never => {
    throw new Error('Plugin screenshots are only available in the Orca desktop app')
  }

  const view: PluginViewDesktop = {
    open: async (params): Promise<PluginViewOpenResult> => {
      if (params.filePath !== undefined) {
        throw new Error(
          'Custom editors of server plugins cannot open outside the Orca desktop app yet; open the panel instead.'
        )
      }
      const plugin = deps.service.findApprovedPlugin(params.pluginKey)
      if (!plugin) {
        throw new Error(`plugin ${params.pluginKey} is not installed, enabled and approved here`)
      }
      const panels = plugin.manifest.contributes.panels.filter((p) => p.ui !== 'components')
      const panel = params.panelId ? panels.find((p) => p.id === params.panelId) : panels[0]
      if (!panel) {
        throw new Error(
          params.panelId
            ? `plugin ${params.pluginKey} has no html panel ${params.panelId}`
            : `plugin ${params.pluginKey} has no html panel`
        )
      }
      const { url, expiresAt } = await link(params.pluginKey, panel.id)
      return {
        pluginKey: params.pluginKey,
        kind: 'link',
        panelId: panel.id,
        title: panel.title ?? panel.id,
        url,
        host: hostLabel,
        expiresAt: new Date(expiresAt).toISOString()
      }
    },
    shot: async () => desktopOnly(),
    shotReplay: async () => desktopOnly(),
    shotEditor: async () => desktopOnly(),
    shotChrome: async () => desktopOnly()
  }

  return {
    link,
    view,
    dispose: async () => {
      handler.closeAll()
      grants.clear()
      const current = listening
      listening = null
      const server = await current?.then((value) => value.server).catch(() => null)
      server?.closeAllConnections()
      await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    }
  }
}
