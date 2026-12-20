import type { AppState } from '../../types'
import type { AppRailPreview } from './ui-slice-contract-contextual'
import type { appendHistoryEntry } from './workspace-navigation-history'
import {
  readWorkspaceHistoryEntry,
  workspaceHistoryEntryMatches
} from './workspace-navigation-workspace-entry'

export function previewWorkspaceHistory(
  state: Pick<AppState, 'appRailPreview' | 'worktreeNavHistory'> &
    Parameters<typeof workspaceHistoryEntryMatches>[0],
  id: string,
  navigation: 'back' | 'forward' | typeof appendHistoryEntry,
  targetIndex?: number
): { appRailPreview?: AppRailPreview } {
  const preview = state.appRailPreview
  if (!preview) {
    return {}
  }
  const isVisitOf = (entry: unknown, visit: string): boolean => {
    const { worktreeId, executionHostId } = readWorkspaceHistoryEntry(visit)
    return workspaceHistoryEntryMatches(state, entry, worktreeId, executionHostId)
  }
  // Only real workspace visits advance this stack. Preview pages cannot truncate its Forward entries.
  const { history, workspaceEntryAtCursor } = preview
  const current = preview.workspaceHistory ?? {
    worktreeNavHistory: history.worktreeNavHistory,
    worktreeNavHistoryIndex: workspaceEntryAtCursor
      ? history.worktreeNavHistory.findLastIndex(
          (entry, i) =>
            i <= history.worktreeNavHistoryIndex && isVisitOf(entry, workspaceEntryAtCursor)
        )
      : -1
  }
  const { worktreeNavHistory: visits, worktreeNavHistoryIndex: cursor } = current
  // Opening a page copies the stack but preserves replay positions in its unchanged prefix.
  if (
    targetIndex !== undefined &&
    isVisitOf(visits[targetIndex], id) &&
    visits.slice(0, targetIndex).every((entry, i) => entry === state.worktreeNavHistory[i])
  ) {
    const workspaceHistory = { worktreeNavHistory: visits, worktreeNavHistoryIndex: targetIndex }
    return { appRailPreview: { ...preview, workspaceHistory } }
  }
  if (isVisitOf(visits[cursor], id) || (navigation === 'back' && cursor <= 0)) {
    return {}
  }
  if (typeof navigation === 'function') {
    const workspaceHistory = navigation(current, id)
    return workspaceHistory === current ? {} : { appRailPreview: { ...preview, workspaceHistory } }
  }
  const index =
    navigation === 'back'
      ? visits.findLastIndex((entry, i) => i < cursor && isVisitOf(entry, id))
      : visits.findIndex((entry, i) => i > cursor && isVisitOf(entry, id))
  if (index < 0) {
    return {}
  }
  const workspaceHistory = { worktreeNavHistory: visits, worktreeNavHistoryIndex: index }
  return { appRailPreview: { ...preview, workspaceHistory } }
}
