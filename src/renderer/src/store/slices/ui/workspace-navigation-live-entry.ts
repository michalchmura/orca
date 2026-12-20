import { isWorkspaceOwnedByThisWindow } from '@/lib/workspace/ownership/window-ownership-client'
import type { WindowOwnershipSnapshot } from '../../../../../shared/window-ownership/window-claims'
import { findFirstIndexedWorktree } from '../../../lib/workspace/ownership/worktree-runtime-owner-index'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { AppState } from '../../types'
import type { WorkspaceScreenEntry } from './workspace-screen-entry'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '../../workspaces/catalog/workspace-record-fields'

type WorkspaceCatalog = Pick<AppState, 'folderWorkspaces' | 'worktreesByRepo'>

/** True when a workspace history entry still exists and is owned by the current window (W28). */
export function isLiveWorkspaceHistoryEntry(
  historyEntry: string | WorkspaceScreenEntry,
  state: WorkspaceCatalog,
  ownershipSnapshot?: WindowOwnershipSnapshot
): boolean {
  const entry = typeof historyEntry === 'string' ? historyEntry : historyEntry.worktreeId
  const workspaceScope = parseWorkspaceKey(entry)
  if (workspaceScope?.type === 'folder') {
    const folder = selectFolderWorkspaces(state).find(
      (workspace) => workspace.id === workspaceScope.folderWorkspaceId
    )
    return (
      folder !== undefined &&
      isWorkspaceOwnedByThisWindow(entry, folder.executionHostId ?? null, ownershipSnapshot)
    )
  }
  const worktree = findFirstIndexedWorktree(selectWorktreesByRepo(state), entry)
  return (
    worktree !== undefined &&
    isWorkspaceOwnedByThisWindow(entry, worktree.hostId ?? null, ownershipSnapshot)
  )
}
