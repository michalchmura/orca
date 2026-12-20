/** What workers set with `badge.set`, by plugin key; only counts above zero are kept. */
export type PluginBadgeCounts = Readonly<Record<string, number>>

/** main → renderer: a new PluginBadgeCounts snapshot. */
export const PLUGIN_BADGES_CHANGED_CHANNEL = 'plugins:badgesChanged'

export function pluginBadgeText(count: number): string {
  return count > 99 ? '99+' : String(count)
}
