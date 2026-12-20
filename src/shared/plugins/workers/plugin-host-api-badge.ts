import { z } from 'zod'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const badgeSetParams = lazyZodSchema(() =>
  z.strictObject({ count: z.number().int().nonnegative() })
)
const badgeSetResult = lazyZodSchema(() => z.object({ ok: z.literal(true) }))

/** The plugin's own count; spread into PLUGIN_HOST_API. */
export const PLUGIN_BADGE_API = {
  'badge.set': spec({
    summary:
      "Sets the plugin's one count of things that need the person: shown on the app rail icon of its first page and added to the Dock icon's number. `count: 0` clears it. Desktop app only. Orca clears it when the plugin is disabled, removed or updated, when its worker crashes and when Orca quits, so set it each time the worker activates.",
    since: 12,
    scope: 'plugin-private',
    capability: null,
    // Why not audited: it only redraws the plugin's own number, possibly many times a minute.
    mutation: false,
    surfaces: WORKER_ONLY,
    params: badgeSetParams,
    result: badgeSetResult
  })
}
