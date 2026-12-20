import { useMemo } from 'react'
import { usePluginBadgeCounts } from '@/store/plugins/badge/plugin-badge-counts'
import type { ActivePluginPanel } from '@/store/plugins/catalog/plugin-contribution-catalog'

/** The count on a page's icon. Why a plugin's first page only: one count on two icons would read as
 *  twice as many. */
export function usePluginPageBadges(
  pages: readonly ActivePluginPanel[]
): (page: ActivePluginPanel) => number {
  const counts = usePluginBadgeCounts()
  return useMemo(() => {
    const first = new Map<string, string>()
    for (const { pluginKey, tabKey } of pages) {
      if (!first.has(pluginKey)) {
        first.set(pluginKey, tabKey)
      }
    }
    return ({ pluginKey, tabKey }) =>
      first.get(pluginKey) === tabKey ? (counts[pluginKey] ?? 0) : 0
  }, [counts, pages])
}
