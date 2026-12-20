import { PluginStatusBarState } from '../status-bar/plugin-status-bar-state'
import { PluginBadgeState } from './plugin-badge-state'

/** What workers draw in Orca's own windows; a headless server passes no `badge`. */
export const createDesktopPluginDisplays = () => ({
  statusBar: new PluginStatusBarState(),
  badge: new PluginBadgeState()
})
