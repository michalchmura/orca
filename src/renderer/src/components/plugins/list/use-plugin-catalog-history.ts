import { useViewPlace } from '@/lib/workspace/screen-history/use-view-place'
import type { PluginPageNavigation } from '../state/use-plugin-page-navigation'
import { isPluginCatalogFilter, type PluginCatalogFilter } from './PluginCatalogLayout'

/** The catalog's tab and the plugin open in it are Back/Forward steps. */
export function usePluginCatalogHistory({
  page,
  tab,
  setTab
}: {
  page: PluginPageNavigation
  tab: PluginCatalogFilter
  setTab: (tab: PluginCatalogFilter) => void
}): void {
  useViewPlace('catalog-tab', tab, (place) =>
    setTab(place !== null && isPluginCatalogFilter(place) ? place : 'all')
  )
  useViewPlace('plugin', page.openKey, (place) =>
    place ? page.open(place, { replace: true }) : page.toCatalog()
  )
}
