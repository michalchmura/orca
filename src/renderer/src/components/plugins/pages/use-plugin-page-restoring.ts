import { useState } from 'react'
import { readSavedScreenHistory } from '@/lib/workspace/screen-history/saved-screen-history'
import { viewOfHistoryEntry } from '@/store/slices/ui/workspace-navigation-history'
import type { AppState } from '@/store/types'
import { useAppStoreFields } from '@/store/use-app-store-keys'

/** The Plugins view is open, and history already says whether it shows a page. */
export function selectPluginsViewRestored(
  state: Pick<AppState, 'activeView' | 'worktreeNavHistory' | 'worktreeNavHistoryIndex'>
): boolean {
  const entry = state.worktreeNavHistory[state.worktreeNavHistoryIndex]
  return (
    state.activeView === 'plugins' && entry !== undefined && viewOfHistoryEntry(entry) === 'plugins'
  )
}

/** After a restart the Plugins view opens before the history that names its page: true until then, so
 *  the plugin list does not show in between. */
export function usePluginPageRestoring(): boolean {
  const restored = useAppStoreFields(
    ['activeView', 'worktreeNavHistory', 'worktreeNavHistoryIndex'],
    selectPluginsViewRestored
  )
  const [savedPage] = useState(() => {
    const saved = readSavedScreenHistory()
    const entry = saved?.worktreeNavHistory[saved.worktreeNavHistoryIndex]
    return typeof entry === 'object' && entry.kind === 'plugin-page'
  })
  return savedPage && !restored
}
