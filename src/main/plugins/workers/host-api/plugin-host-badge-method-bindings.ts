import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'

/** Sets the calling plugin's own count. */
export type PluginBadgeServices = { set(pluginId: string, count: number): void }

export const PLUGIN_BADGE_HANDLERS = {
  'badge.set': bind(
    PLUGIN_HOST_API['badge.set'],
    async ({ count }, { pluginId, services, scope }) => {
      if (!services.badge) {
        throw new PluginHostCallError('unavailable', 'this Orca has no window to show a badge in')
      }
      // Why: a call still in flight when its worker crashed must not bring the cleared count back.
      scope.signal?.throwIfAborted()
      services.badge.set(pluginId, count)
      return { ok: true as const }
    }
  )
} satisfies Record<string, BoundPluginHostMethod>
