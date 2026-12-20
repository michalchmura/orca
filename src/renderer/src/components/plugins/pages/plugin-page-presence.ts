import type { PluginHostListEntry } from '../../../../../shared/plugins/plugin-list-entry'
import {
  isLivePlugin,
  usePluginPanelsStore,
  type PluginPanelsFetchStatus
} from '@/store/plugins/catalog/plugin-contribution-catalog'
import { useAppStoreKey } from '@/store/use-app-store-keys'

/**
 * Whether the open page should give way to the view before it: its plugin was removed or turned off,
 * or an update dropped the page. A plugin that failed, waits for approval or is still loading keeps
 * its page, which says so and comes back by itself.
 */
export function isPluginPageGone(
  tabKey: string,
  state: {
    pluginSystemEnabled: boolean
    plugins: readonly PluginHostListEntry[]
    fetchStatus: PluginPanelsFetchStatus
  }
): boolean {
  if (!state.pluginSystemEnabled) {
    return true
  }
  if (state.fetchStatus !== 'ready') {
    return false
  }
  const plugin = state.plugins.find((entry) => tabKey.startsWith(`plugin:${entry.pluginKey}/`))
  if (!plugin || plugin.status === 'disabled') {
    return true
  }
  return (
    isLivePlugin(plugin) &&
    !plugin.panels.some((panel) => panel.placement === 'page' && panel.tabKey === tabKey)
  )
}

export function usePluginPageGone(tabKey: string | null): boolean {
  const pluginSystemEnabled = useAppStoreKey(
    'settings',
    (settings) => settings === null || settings.pluginSystemEnabled === true
  )
  return usePluginPanelsStore(
    ({ plugins, fetchStatus }) =>
      tabKey !== null && isPluginPageGone(tabKey, { pluginSystemEnabled, plugins, fetchStatus })
  )
}

/** Whether the page keeps the workspace list beside it; null while its plugin is not loaded yet. */
export function pluginPageKeepsWorkspaceList(
  tabKey: string | null,
  state: { plugins: readonly PluginHostListEntry[]; fetchStatus: PluginPanelsFetchStatus }
): boolean | null {
  const page = state.plugins.flatMap(({ panels }) => panels).find((p) => p.tabKey === tabKey)
  if (page) {
    return page.keepsWorkspaceList === true
  }
  return tabKey === null || state.fetchStatus === 'ready' ? false : null
}
