import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { PluginPanelCaller } from '../../../shared/plugins/workers/plugin-panel-bridge-protocol'
import type { PluginRuntimeDelegate } from '../workers/host-api/plugin-host-service-bindings'

/**
 * Open frames a paired desktop shows, by panel id, with the workspace that desktop has focused.
 * For those frames that is the focused workspace; this host's own window (if any) is not theirs.
 */
const viewedWorkspaces = new Map<string, string | null>()

export function setPluginFrameViewer(panelId: string, workspaceId: string | null): void {
  viewedWorkspaces.set(panelId, workspaceId)
}

export function clearPluginFrameViewer(panelId: string): void {
  viewedWorkspaces.delete(panelId)
}

export function isPluginFrameViewer(panelId: string): boolean {
  return viewedWorkspaces.has(panelId)
}

/** What a worker hears about a paired frame's request: the workspace its person is looking at. */
export function pluginFrameViewerOf(panelId: string): Pick<PluginPanelCaller, 'viewer'> {
  const workspaceId = viewedWorkspaces.get(panelId)
  return workspaceId === undefined ? {} : { viewer: { workspaceId } }
}

const shownWorktree = lazyZodSchema(() =>
  z.object({
    worktree: z.object({
      id: z.string(),
      path: z.string(),
      branch: z.string().nullish(),
      displayName: z.string(),
      identity: z.object({ key: z.string() }).nullish()
    })
  })
)

/** `delegate` with the focused workspace of the frame that calls. */
export function pluginDelegateForFrame(
  delegate: PluginRuntimeDelegate,
  panelId: string | undefined
): PluginRuntimeDelegate {
  if (panelId === undefined || !isPluginFrameViewer(panelId)) {
    return delegate
  }
  return {
    ...delegate,
    resolveActiveWorktreeContext: async () => {
      const workspaceId = viewedWorkspaces.get(panelId)
      if (!workspaceId || !delegate.callRuntime) {
        return null
      }
      const { worktree } = shownWorktree.parse(
        await delegate.callRuntime('worktree.show', {
          worktree: workspaceId.startsWith('identity:') ? workspaceId : `id:${workspaceId}`,
          matchFolderWorkspaces: true
        })
      )
      return {
        worktreeId: worktree.id,
        ...(worktree.identity ? { identityKey: worktree.identity.key } : {}),
        path: worktree.path,
        branch: worktree.branch ?? '',
        displayName: worktree.displayName
      }
    }
  }
}
