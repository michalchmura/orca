import type { AppState } from '../../types'
import { viewOfHistoryEntry } from './workspace-navigation-history'

/** Closing Settings or another page that only the recorder adds to history: the plugin page it opened
 *  over is the current entry, so the cursor goes back to it, or on to it after Back. */
export function returnToView(
  state: AppState,
  view: AppState['activeView']
): Pick<AppState, 'activeView' | 'worktreeNavHistoryIndex'> {
  const { worktreeNavHistory: history, worktreeNavHistoryIndex: cursor } = state
  if (view !== 'plugins') {
    return { activeView: view, worktreeNavHistoryIndex: cursor }
  }
  const views = history.map(viewOfHistoryEntry)
  const behind = views.lastIndexOf(view, Math.max(cursor, 0))
  const opener = behind === -1 ? views.indexOf(view) : behind
  return { activeView: view, worktreeNavHistoryIndex: opener === -1 ? cursor : opener }
}
