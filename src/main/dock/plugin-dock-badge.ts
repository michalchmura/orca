import type { PluginService } from '../plugins/plugin-service'
import { setPluginDockBadgeCount } from './unread-badge'

/** Adds the workers' counts to the Dock's; its handlers also run where there is no Electron. */
export function bindPluginDockBadge({ options: { badge } }: Pick<PluginService, 'options'>): void {
  if (!badge) {
    return
  }
  setPluginDockBadgeCount(badge.total())
  badge.onChanged(() => setPluginDockBadgeCount(badge.total()))
}
