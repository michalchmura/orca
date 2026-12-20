import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'

/** Orca's window answers these before they reach main; any other frame host has no history. */
async function noHistory(): Promise<never> {
  throw new PluginHostCallError('unavailable', 'this page is not in an Orca window with history')
}

export const PLUGIN_HISTORY_HANDLERS = {
  'history.push': bind(PLUGIN_HOST_API['history.push'], noHistory),
  'history.replace': bind(PLUGIN_HOST_API['history.replace'], noHistory),
  'history.read': bind(PLUGIN_HOST_API['history.read'], noHistory)
} satisfies Record<string, BoundPluginHostMethod>
