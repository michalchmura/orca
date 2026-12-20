import { useLayoutEffect, useRef } from 'react'
import type { AppRailItemId } from '@/components/app-rail/AppRailButton'
import { railItemOwningFocus } from '@/components/app-rail/app-rail-focus-ownership'
import { useAppStore } from '@/store/index'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { collectPluginPages } from './plugin-pages'

/** The rail item that had focus before a change was drawn. Noted here when the plugin pages change:
 *  turning a plugin off can remove its focused button, or the last reason for More. */
export function usePluginPageRailFocusOwner(
  toolbarRef: React.RefObject<HTMLElement | null>
): React.RefObject<AppRailItemId | null> {
  const ownerRef = useRef<AppRailItemId | null>(null)
  useLayoutEffect(() => {
    const read = (): string =>
      useAppStore.getState().settings?.pluginSystemEnabled === true
        ? collectPluginPages(usePluginPanelsStore.getState().plugins)
            .map((page) => page.tabKey)
            .join()
        : ''
    let key = read()
    const sample = (): void => {
      const next = read()
      if (next !== key && toolbarRef.current) {
        ownerRef.current = railItemOwningFocus(toolbarRef.current) ?? ownerRef.current
      }
      key = next
    }
    const stopPlugins = usePluginPanelsStore.subscribe(sample)
    const stopSettings = subscribeAppStoreKeys(['settings'], sample)
    return () => {
      stopPlugins()
      stopSettings()
    }
  }, [toolbarRef])
  return ownerRef
}
