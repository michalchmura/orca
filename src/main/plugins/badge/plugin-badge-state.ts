import type { PluginBadgeCounts } from '../../../shared/plugins/contributions/plugin-badge-counts'

/** The counts workers set with `badge.set`, each tied to the plugin install that set it. Session-only. */
export class PluginBadgeState {
  private counts: PluginBadgeCounts = {}
  private readonly revisions = new Map<string, string>()
  private readonly listeners = new Set<(counts: PluginBadgeCounts) => void>()

  set(pluginKey: string, revision: string, count: number): void {
    this.revisions.set(pluginKey, revision)
    if ((this.counts[pluginKey] ?? 0) !== count) {
      const { [pluginKey]: _previous, ...others } = this.counts
      this.publish(count > 0 ? { ...others, [pluginKey]: count } : others)
    }
  }

  /** Drops counts whose plugin no longer runs that install (`revisionOf` null or different). */
  prune(revisionOf: (pluginKey: string) => string | null): void {
    const stale = [...this.revisions].filter(([key, revision]) => revisionOf(key) !== revision)
    const next = { ...this.counts }
    for (const [key] of stale) {
      this.revisions.delete(key)
      delete next[key]
    }
    if (Object.keys(next).length !== Object.keys(this.counts).length) {
      this.publish(next)
    }
  }

  snapshot(): PluginBadgeCounts {
    return this.counts
  }

  total(): number {
    return Object.values(this.counts).reduce((sum, count) => sum + count, 0)
  }

  onChanged(listener: (counts: PluginBadgeCounts) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private publish(counts: PluginBadgeCounts): void {
    this.counts = counts
    for (const listener of this.listeners) {
      listener(counts)
    }
  }
}
