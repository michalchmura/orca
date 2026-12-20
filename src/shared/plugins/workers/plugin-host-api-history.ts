import { z } from 'zod'
import { PANELS_ONLY, spec } from './plugin-host-method-spec'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const PLUGIN_HISTORY_STATE_MAX_BYTES = 2048
export const PLUGIN_HISTORY_TITLE_MAX_LENGTH = 120
/** Steps one page may add before it has to wait. */
export const PLUGIN_HISTORY_PUSH_LIMIT = { maxMessages: 10, perMs: 10_000 }

export const pluginHistoryStepSchema = lazyZodSchema(() =>
  z.strictObject({
    /** Opaque to Orca, which saves it on this computer in plain text. */
    state: z
      .json()
      .refine(
        (state) =>
          new TextEncoder().encode(JSON.stringify(state)).length <= PLUGIN_HISTORY_STATE_MAX_BYTES,
        `state must be at most ${PLUGIN_HISTORY_STATE_MAX_BYTES} bytes as JSON`
      ),
    title: z.string().min(1).max(PLUGIN_HISTORY_TITLE_MAX_LENGTH)
  })
)
export type PluginHistoryStep = z.output<typeof pluginHistoryStepSchema>

const historyOk = lazyZodSchema(() => z.object({ ok: z.literal(true) }))
const historyReadParams = lazyZodSchema(() => z.strictObject({}).optional())
const historyReadResult = lazyZodSchema(() =>
  z.object({ step: pluginHistoryStepSchema.nullable() })
)

export const isPluginHistoryMethod = (method: string): boolean => method.startsWith('history.')

/** A components panel is drawn by Orca, so it has no page to hand a step back to. */
export const withoutPluginHistory = <M extends string>(methods: readonly M[]): M[] =>
  methods.filter((method) => !isPluginHistoryMethod(method))

const common = {
  since: 13,
  scope: 'plugin-private',
  capability: null,
  mutation: false,
  surfaces: PANELS_ONLY
} as const

/** A page's or panel's own Back/Forward steps. Orca's window answers these; main never sees them. */
export const PLUGIN_HISTORY_API = {
  'history.push': spec({
    ...common,
    summary: `Adds a step to Orca's Back/Forward history for what this HTML page or panel now shows, and drops Forward. \`state\` is any JSON up to ${PLUGIN_HISTORY_STATE_MAX_BYTES} bytes: ids, never secrets, as it is saved in plain text. Orca hands it back with \`history.restore\`. At most ${PLUGIN_HISTORY_PUSH_LIMIT.maxMessages} in ${PLUGIN_HISTORY_PUSH_LIMIT.perMs / 1000} s, then \`rate_limited\`; \`unavailable\` while hidden.`,
    params: pluginHistoryStepSchema,
    result: historyOk
  }),
  'history.replace': spec({
    ...common,
    summary:
      'Changes the current step instead of adding one, such as for a filter. `unavailable` while hidden.',
    params: pluginHistoryStepSchema,
    result: historyOk
  }),
  'history.read': spec({
    ...common,
    summary:
      'The step to show, or null for the first view. Read it once at start, after listening for `history.restore`: Back, Forward or a restart may have opened the page.',
    params: historyReadParams,
    result: historyReadResult
  })
}
