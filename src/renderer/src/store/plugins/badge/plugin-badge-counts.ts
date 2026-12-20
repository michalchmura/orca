import { useEffect } from 'react'
import { create } from 'zustand'
import type { PluginBadgeCounts } from '../../../../../shared/plugins/contributions/plugin-badge-counts'

/** Mirrors main's snapshot of what workers set with `badge.set`. */
export const usePluginBadgeStore = create<{ counts: PluginBadgeCounts }>(() => ({ counts: {} }))

let watching = false

function watchPluginBadges(): void {
  const plugins = window.api?.plugins
  if (watching || !plugins?.badgeCounts || !plugins.onBadgesChanged) {
    return
  }
  watching = true
  let pushed = false
  plugins.onBadgesChanged((counts) => {
    pushed = true
    usePluginBadgeStore.setState({ counts })
  })
  void plugins
    .badgeCounts()
    // Why: a push that overtook this first read is newer.
    .then((counts) => pushed || usePluginBadgeStore.setState({ counts }))
    .catch(() => undefined)
}

export function usePluginBadgeCounts(): PluginBadgeCounts {
  useEffect(watchPluginBadges, [])
  return usePluginBadgeStore((state) => state.counts)
}
