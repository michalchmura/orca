import { randomUUID } from 'node:crypto'
import { defineMethod, defineStreamingMethod, notShared, type RpcContext } from '../../core'
import { bindStructuredAgentSessionStream } from '../structured-sessions/subscriptions/structured-agent-session-status-stream'
import { PLUGIN_HOST_API } from '../../../../../shared/plugins/workers/plugin-host-api'
import type { PluginHostCallOutcome } from '../../../../../shared/plugins/frames/plugin-protocol'
import {
  offersPairedFrame,
  PLUGIN_PAIRED_FRAME_CALL_METHOD,
  PLUGIN_PAIRED_FRAME_FOCUS_METHOD,
  PLUGIN_PAIRED_FRAME_OPEN_METHOD,
  PluginPairedFrameCallParams,
  PluginPairedFrameFocusParams,
  PluginPairedFrameOpenParams,
  type PluginPairedFrameEvent
} from '../../../../../shared/plugins/frames/plugin-paired-frame'
import type { PluginService } from '../../../../plugins/plugin-service'
import {
  clearPluginFrameViewer,
  setPluginFrameViewer
} from '../../../../plugins/panels/plugin-frame-viewers'
import { requirePluginServiceReady } from './plugins'

/**
 * This host's plugin frames, shown by a paired desktop (plugin-paired-frame.ts). The session token
 * never leaves this host: the desktop names its viewer, which lives as long as its open stream.
 */

type Viewer = {
  pluginKey: string
  panelId: string
  ownerKey: string
  sessionToken: string
  caller: string
  emit: (event: PluginPairedFrameEvent) => void
}

const viewers = new Map<string, Viewer>()

function callerOf(context: RpcContext): string {
  return context.pairedDeviceId ?? context.clientId ?? 'local'
}

function viewerFor(viewerId: string, context: RpcContext): Viewer | null {
  const viewer = viewers.get(viewerId)
  return viewer && viewer.caller === callerOf(context) ? viewer : null
}

const refused = (code: 'unavailable' | 'invalid_params' | 'capability_denied', error: string) =>
  ({ ok: false, code, error }) satisfies PluginHostCallOutcome

/**
 * What only a window can do, asked by a paired frame: the desktop that shows the frame does it,
 * with this host's file or terminal and this host's grant for the plugin. Null: any other method.
 */
async function showInViewer(
  service: PluginService,
  context: RpcContext,
  viewer: Viewer,
  action: string,
  input: unknown
): Promise<PluginHostCallOutcome | null> {
  if (action !== 'editor.open' && action !== 'terminal.focus') {
    return null
  }
  if (!service.getGrantedCapabilities(viewer.pluginKey)?.includes('workspace:write')) {
    return refused('capability_denied', 'plugin does not have the "workspace:write" capability')
  }
  if (action === 'terminal.focus') {
    const params = PLUGIN_HOST_API[action].params.safeParse(input)
    if (!params.success) {
      return refused('invalid_params', 'terminal.focus needs a terminal id')
    }
    viewer.emit({ type: 'focus-terminal', terminalId: params.data.terminalId })
    return { ok: true, value: { focused: true } }
  }
  const params = PLUGIN_HOST_API[action].params.safeParse(input)
  if (!params.success) {
    return refused('invalid_params', 'editor.open needs a workspace and a path inside it')
  }
  const { workspaceId, path } = params.data
  const worktree = await context.runtime.parts.catalog.showManagedWorktree(
    workspaceId.startsWith('identity:') ? workspaceId : `id:${workspaceId}`,
    undefined,
    { matchFolders: true }
  )
  viewer.emit({ type: 'open-file', worktreeId: worktree.id, relativePath: path })
  return { ok: true, value: { opened: true } }
}

export const PLUGIN_PAIRED_FRAME_METHODS = [
  defineStreamingMethod({
    name: PLUGIN_PAIRED_FRAME_OPEN_METHOD,
    ...notShared('host-admin'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: PluginPairedFrameOpenParams,
    handler: async (params, context, emitRaw) => {
      const emit = (event: PluginPairedFrameEvent): void => emitRaw(event)
      const { pluginKey, surface, contributionId } = params
      const service = await requirePluginServiceReady()
      await service.whenReady()
      const refuse = (reason: 'missing' | 'off' | 'outdated'): void => {
        emit({ type: 'refused', reason })
        emit({ type: 'end' })
      }
      const plugin = service.findApprovedPlugin(pluginKey)
      if (!plugin) {
        refuse(service.findValidPlugin(pluginKey) ? 'off' : 'missing')
        return
      }
      const html = await service.panels.readSource(pluginKey, surface, contributionId)
      if (html === null || !offersPairedFrame(html)) {
        refuse('outdated')
        return
      }
      const manifestRevision = JSON.stringify(plugin.manifest)
      const viewerId = randomUUID()
      const ownerKey = `paired-frame:${viewerId}`
      const entry = await (surface === 'panel'
        ? service.panels.open(ownerKey, pluginKey, contributionId, undefined, { shell: false })
        : service.panels.openCustomEditor(ownerKey, pluginKey, contributionId, undefined, {
            shell: false
          }))
      const session = entry ? service.panels.sessionCaller(ownerKey, entry.sessionToken) : null
      if (!entry || !session) {
        refuse('off')
        return
      }
      const panelId = session.caller.id
      setPluginFrameViewer(panelId, params.workspaceId ?? null)
      let stopPush: (() => void) | null = null
      let stopWatching: (() => void) | null = null
      const stream = bindStructuredAgentSessionStream(context, ownerKey, () => {
        viewers.delete(viewerId)
        clearPluginFrameViewer(panelId)
        stopPush?.()
        stopWatching?.()
        service.panels.revokeOwner(ownerKey)
        emit({ type: 'end' })
      })
      if (stream.isClosed()) {
        return
      }
      viewers.set(viewerId, {
        pluginKey,
        panelId,
        ownerKey,
        sessionToken: entry.sessionToken,
        caller: callerOf(context),
        emit
      })
      // An update, a disable or a removal ends the session; the desktop then asks again.
      stopWatching = service.onChanged(() => {
        const current = service.findApprovedPlugin(pluginKey, true)
        if (
          current?.rootDir !== plugin.rootDir ||
          JSON.stringify(current.manifest) !== manifestRevision
        ) {
          stream.close()
        }
      })
      emit({ type: 'ready', viewerId, html, version: plugin.manifest.version ?? '' })
      const stop = await service.panelBridge.open(session.caller, pluginKey, (push) =>
        emit({ type: 'push', push })
      )
      stopPush = stop
      if (stream.isClosed()) {
        stop()
      }
    }
  }),
  defineMethod({
    name: PLUGIN_PAIRED_FRAME_CALL_METHOD,
    ...notShared('host-admin'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: PluginPairedFrameCallParams,
    handler: async (params, context): Promise<{ outcome: PluginHostCallOutcome }> => {
      const viewer = viewerFor(params.viewerId, context)
      if (!viewer) {
        return { outcome: refused('unavailable', 'this panel session ended') }
      }
      const service = await requirePluginServiceReady()
      const shown = await showInViewer(service, context, viewer, params.action, params.params)
      // No desktop origin: methods that need the person's own window stay refused.
      return {
        outcome:
          shown ??
          (await service.panels.execute(viewer.ownerKey, {
            sessionToken: viewer.sessionToken,
            action: params.action,
            params: params.params
          }))
      }
    }
  }),
  defineMethod({
    name: PLUGIN_PAIRED_FRAME_FOCUS_METHOD,
    ...notShared('host-admin'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: PluginPairedFrameFocusParams,
    handler: async (params, context) => {
      const viewer = viewerFor(params.viewerId, context)
      if (viewer) {
        setPluginFrameViewer(viewer.panelId, params.workspaceId ?? null)
        ;(await requirePluginServiceReady()).panelBridge.replayWorkspace(viewer.panelId)
      }
      return { focused: viewer !== null }
    }
  })
]
