import type { Store } from '../persistence/loading-store/store'
import {
  normalizePluginConsents,
  normalizePluginIdList
} from '../../shared/plugins/approval/plugin-consent-state'
import { getActiveTeamCapabilities } from '../orca-profiles/cloud-auth/active-team-capabilities'
import { getCatalogManagingTeams } from './catalog/plugin-marketplace-team-policy'
import { getRequiredTeamPlugins } from './installation/plugin-team-install-policy'
import { isPluginSystemEffectivelyEnabled } from '../startup/plugin-startup/idle-plugin-inventory'
import type { PluginServiceOptions } from './plugin-service-options'

export type PluginServiceStoreOptions = Pick<
  PluginServiceOptions,
  | 'isPluginSystemEnabled'
  | 'getDisabledPlugins'
  | 'getRequiredPlugins'
  | 'getCatalogManagingTeams'
  | 'getPluginConsents'
  | 'getDevPluginPaths'
>

/** The PluginService options read from settings and team policy, as desktop builds them. */
export function pluginServiceStoreOptions(store: Store): PluginServiceStoreOptions {
  return {
    // With the setting off or team policy disabled, discovery returns nothing.
    isPluginSystemEnabled: () => isPluginSystemEffectivelyEnabled(store.getSettings()),
    getDisabledPlugins: () => normalizePluginIdList(store.getSettings().disabledPlugins),
    getRequiredPlugins: getRequiredTeamPlugins,
    getCatalogManagingTeams: (source) =>
      getCatalogManagingTeams(source, getActiveTeamCapabilities()),
    getPluginConsents: () => normalizePluginConsents(store.getSettings().pluginConsents),
    getDevPluginPaths: () => normalizePluginIdList(store.getSettings().devPluginPaths)
  }
}
