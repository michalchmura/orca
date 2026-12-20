import { broadcastToAllWindows } from '../../host/full-window-broadcast-port'
import type { PluginService } from '../../plugins/plugin-service'
import { pluginStatusBarRevision } from '../../plugins/status-bar/plugin-status-bar-state'
import { PLUGIN_BADGES_CHANGED_CHANNEL } from '../../../shared/plugins/contributions/plugin-badge-counts'
import type { IpcHandleRegistrar } from '../lazy-ipc-group'

/** Shows the workers' counts in every window, and drops those of stopped plugins. */
export function registerPluginBadgeHandlers(
  pluginService: PluginService,
  ipc: IpcHandleRegistrar
): void {
  const { badge } = pluginService.options
  ipc.handle('plugins:badgeCounts', () => badge?.snapshot() ?? {})
  if (!badge) {
    return
  }
  const isRestarting = (key: string | undefined): key is string =>
    key !== undefined && pluginService.workerState(key).state === 'restarting'
  let restarting = new Set<string>()
  pluginService.onChanged(() => {
    const nowRestarting = new Set(
      pluginService
        .getDiscovered()
        .map((plugin) => plugin.pluginKey)
        .filter(isRestarting)
    )
    badge.prune((pluginKey) => {
      const plugin = pluginService.findApprovedPlugin(pluginKey, true)
      // Why only a new restart: the next worker may already have set its count while it starts.
      const crashed =
        pluginService.workerState(pluginKey).state === 'errored' ||
        (nowRestarting.has(pluginKey) && !restarting.has(pluginKey))
      return plugin && !crashed ? pluginStatusBarRevision(plugin) : null
    })
    restarting = nowRestarting
  })
  badge.onChanged((counts) => broadcastToAllWindows(PLUGIN_BADGES_CHANGED_CHANNEL, counts))
}
