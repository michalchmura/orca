import { BrowserWindow, ipcMain } from 'electron'
import { setPluginDockBadgeCount } from '../../dock/unread-badge'
import type { PluginService } from '../../plugins/plugin-service'
import { pluginStatusBarRevision } from '../../plugins/status-bar/plugin-status-bar-state'
import { PLUGIN_BADGES_CHANGED_CHANNEL } from '../../../shared/plugins/contributions/plugin-badge-counts'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

/** Shows the workers' counts in every window and on the Dock, and drops those of stopped plugins. */
export function registerPluginBadgeHandlers(
  pluginService: PluginService,
  ipc: IpcHandleRegistrar = ipcMain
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
  setPluginDockBadgeCount(badge.total())
  badge.onChanged((counts) => {
    setPluginDockBadgeCount(badge.total())
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(PLUGIN_BADGES_CHANGED_CHANNEL, counts)
      }
    }
  })
}
