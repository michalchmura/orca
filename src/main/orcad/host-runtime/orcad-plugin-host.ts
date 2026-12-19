import { join } from 'node:path'
import type { Store } from '../../persistence/loading-store/store'
import type { BackendServiceCleanup } from '../../backend/service-composition'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { AgentHookServer } from '../../agent-hooks/server/agent-hook-server'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { pluginHostVersion } from '../../../shared/plugins/installation/plugin-host-version'
import { defaultOrcadAppVersion } from '../updates/orcad-remote-updater-eligibility'
import { PluginService } from '../../plugins/plugin-service'
import { PluginKillListService } from '../../plugins/catalog/plugin-kill-list-service'
import { PluginImageCache } from '../../plugins/media/plugin-image-cache'
import { getPluginsDataDir } from '../../plugins/discovery/plugin-discovery'
import { findTeamPluginBlock } from '../../plugins/installation/plugin-team-install-policy'
import { pluginServiceStoreOptions } from '../../plugins/plugin-service-store-options'
import {
  createPluginEditorTypographySource,
  watchPluginEditorTypography
} from '../../plugins/appearance/plugin-editor-typography'
import {
  bindPluginRuntime,
  createPluginAgentStatusForwarder,
  watchPluginWorkspaceContext
} from '../../plugins/runtime/plugin-runtime-binding'
import { setPluginHookRunner } from '../../plugins/hooks/plugin-hook-dispatch'
import { projectPluginAgentStatusChangedPayload } from '../../plugins/events/plugin-agent-status-event'
import { emitPluginWorktreeLifecycle } from '../../startup/plugin-startup/emit-plugin-worktree-lifecycle'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../worker-threads/worker-thread-entry-path'
import {
  createLazyPluginMarketplaceServicesLoader,
  type PluginMarketplaceServicesHost
} from '../../startup/plugin-startup/lazy-plugin-marketplace-services'
import { createOfficialMarketplaceSeedRequester } from '../../startup/plugin-startup/plugin-startup-background-tasks'
import { isPluginSystemEffectivelyEnabled } from '../../startup/plugin-startup/idle-plugin-inventory'
import { bindPluginRpcServices } from '../../startup/plugin-startup/main-process-plugin-rpc'
import {
  teamPluginPolicySnapshot,
  watchTeamPluginPolicy
} from '../../startup/plugin-startup/team-plugin-policy-reconciliation'
import {
  setPluginInstallServicesForRpc,
  setPluginServiceForRpc,
  setPluginViewForRpc
} from '../../runtime/rpc/methods/plugins/plugin-rpc-slots'
import {
  PluginStatusBarState,
  pluginStatusBarRevision
} from '../../plugins/status-bar/plugin-status-bar-state'
import { createOrcadPluginPanelGateway } from './plugin-panel-gateway/plugin-panel-gateway'

// Like desktop: catalog fetches and team policy must not compete with startup.
const PLUGIN_MARKETPLACE_STARTUP_DELAY_MS = 15_000

/** Plugins on headless `orca serve`: desktop's hooks, events and RPC, minus windows and panels. */
export async function startOrcadPluginHost(input: {
  runtime: OrcaRuntimeService
  store: Store
  agentHookServer: AgentHookServer
  userDataPath: string
  registerCleanup: (cleanup: BackendServiceCleanup) => void
}): Promise<PluginService> {
  const { runtime, store, agentHookServer, userDataPath, registerCleanup } = input
  const app = getAppEnvironment()
  // The shipped app's version, as desktop checks it; app.getVersion() is the server slot's.
  const hostVersion = pluginHostVersion(defaultOrcadAppVersion())
  const pluginsDataDir = getPluginsDataDir(userDataPath)
  const pluginSystemEnabled = (): boolean => isPluginSystemEffectivelyEnabled(store.getSettings())
  const killList = new PluginKillListService({ pluginsDataDir })
  const host: PluginMarketplaceServicesHost = {
    pluginService: null,
    pluginKillListService: killList,
    pluginMarketplaceService: null,
    pluginMarketplaceInstaller: null,
    ensurePluginMarketplaceServices: null
  }
  // As on desktop, cached revocations load before any discovery path (startup, settings, policy).
  await killList
    .initialize()
    .catch((error) => console.warn('[plugins] failed to load plugin safety list:', error))
  const getPluginBlock = (key: string) => killList.find(key) ?? findTeamPluginBlock(key)
  const ensureMarketplaceServices = createLazyPluginMarketplaceServicesLoader({
    core: host,
    store,
    pluginsDataDir,
    userDataPath,
    hostVersion,
    imageCache: new PluginImageCache(join(pluginsDataDir, 'image-cache')),
    getPluginBlock
  })
  host.ensurePluginMarketplaceServices = ensureMarketplaceServices
  const requestCatalogSeed = createOfficialMarketplaceSeedRequester({
    core: host,
    store,
    ensureMarketplaceServices
  })
  const service = new PluginService({
    userDataPath,
    hostVersion,
    ...pluginServiceStoreOptions(store),
    getPluginKillListEntry: getPluginBlock,
    // Plain Node forks the worker host from beside this bundle, like orcad's other workers.
    hostEntryPath: resolveWorkerThreadEntryPath(
      currentWorkerEntryLayout(__dirname),
      'plugin-host-entry.js'
    ),
    editorTypography: createPluginEditorTypographySource(store),
    // Read by the panel gateway's status list; no window shows it here.
    statusBar: new PluginStatusBarState()
  })
  host.pluginService = service

  const cleanups: (() => void)[] = []
  cleanups.push(watchPluginEditorTypography({ store, events: () => service }))
  cleanups.push(
    killList.onChanged(() => {
      void service
        .reconcileActivationState()
        .catch((error) =>
          console.warn('[plugins] failed to apply plugin safety-list refresh:', error)
        )
    })
  )
  const syncKillList = (enabled: boolean): void => {
    // Packaged only, as on desktop: dev and e2e runs must not reach the network unasked.
    if (!app.isPackaged()) {
      return
    }
    if (enabled) {
      void killList
        .refresh()
        .catch((error) =>
          console.warn('[plugins] failed to refresh plugin safety list; using cached state:', error)
        )
    }
    killList.syncPeriodicRefresh(enabled)
  }
  let effectivelyEnabled = pluginSystemEnabled()
  const syncEffectiveEnablement = (): void => {
    const enabled = pluginSystemEnabled()
    if (enabled === effectivelyEnabled) {
      return
    }
    effectivelyEnabled = enabled
    syncKillList(enabled)
    if (enabled) {
      requestCatalogSeed()
    }
  }
  cleanups.push(
    store.onSettingsChanged((updates) => {
      if (updates.pluginSystemEnabled !== undefined) {
        syncEffectiveEnablement()
      }
      if ('pluginSystemEnabled' in updates || 'devPluginPaths' in updates) {
        void service.refresh().catch((error) => {
          console.warn('[plugins] failed to apply plugin settings change:', error)
        })
      }
    })
  )

  cleanups.push(() => setPluginHookRunner(null))
  const delegate = bindPluginRuntime(service, runtime, agentHookServer, undefined, undefined, (c) =>
    cleanups.push(c)
  )
  cleanups.push(() => {
    setPluginServiceForRpc(null)
    setPluginInstallServicesForRpc(null)
  })
  bindPluginRpcServices(store, service, ensureMarketplaceServices, {})
  // `orca plugin open` here answers a single-use link a paired desktop opens in a browser tab.
  const panelGateway = createOrcadPluginPanelGateway({
    service,
    serverVersion: defaultOrcadAppVersion()
  })
  setPluginViewForRpc(panelGateway.view)
  cleanups.push(() => {
    setPluginViewForRpc(null)
    void panelGateway.dispose()
  })
  cleanups.push(
    service.onChanged(() =>
      service.options.statusBar?.prune((pluginKey) => {
        const plugin = service.findApprovedPlugin(pluginKey, true)
        return plugin ? pluginStatusBarRevision(plugin) : null
      })
    )
  )
  const forwardAgentStatus = createPluginAgentStatusForwarder(delegate, service)
  cleanups.push(
    agentHookServer.subscribeEnrichedStatus((enriched) =>
      forwardAgentStatus(
        () => projectPluginAgentStatusChangedPayload(enriched, store),
        enriched.terminalHandle
      )
    )
  )
  cleanups.push(
    watchPluginWorkspaceContext({
      delegate,
      events: service,
      onSessionWritten: (listener) => store.onWorkspaceSessionWritten(listener),
      onStateWritten: (listener) => store.onStateWritten(listener)
    })
  )
  cleanups.push(
    runtime.parts.events.onWorktreeLifecycle((event) => emitPluginWorktreeLifecycle(service, event))
  )

  // Hook dispatch reads discovery's result, so the host is not ready (and no launch starts) before it.
  const initialPolicySnapshot = teamPluginPolicySnapshot()
  const initialRefresh = service.initialize()
  const initialRefreshScanId = service.getLatestEnqueuedScanId()
  await initialRefresh.catch((error) =>
    console.warn('[plugins] failed to initialize plugin service:', error)
  )
  syncKillList(effectivelyEnabled)
  // No windows to notify of required-plugin failures; `orca plugin list` reads them.
  cleanups.push(
    watchTeamPluginPolicy(
      service,
      ensureMarketplaceServices,
      PLUGIN_MARKETPLACE_STARTUP_DELAY_MS,
      store,
      {
        initialRefresh: {
          snapshot: initialPolicySnapshot,
          scanId: initialRefreshScanId,
          promise: initialRefresh
        },
        onPolicyChanged: syncEffectiveEnablement
      }
    )
  )

  const catalogSeedTimer = setTimeout(() => {
    if (effectivelyEnabled) {
      requestCatalogSeed()
    }
  }, PLUGIN_MARKETPLACE_STARTUP_DELAY_MS)
  catalogSeedTimer.unref?.()

  registerCleanup(async () => {
    clearTimeout(catalogSeedTimer)
    for (const undo of cleanups.toReversed()) {
      try {
        undo()
      } catch (error) {
        console.warn('[plugins] failed to release a plugin host binding:', error)
      }
    }
    killList.dispose()
    await service.dispose()
  })
  return service
}
