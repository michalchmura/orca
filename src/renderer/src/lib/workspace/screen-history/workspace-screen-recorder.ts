import { subscribeOpenBotItems } from '@/components/bots/items/use-bot-item-walk'
import { selectPageWorkspace } from '@/lib/workspace/activation/worktree-nav-view-history-replay'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-client'
import { useAppStore } from '@/store/index'
import { showViewPlaces, subscribeViewPlaces } from '@/store/navigation/view-places'
import { selectStartPageShown } from '@/store/slices/ui/start-page-state'
import {
  getHistoryEntryKey,
  setWorktreeNavScreenHooks,
  type WorktreeNavHistoryPluginPageEntry
} from '@/store/slices/ui/workspace-navigation-history'
import { isScreenEntry, type WorkspaceScreenEntry } from '@/store/slices/ui/workspace-screen-entry'
import { subscribeAppStoreKeys, type AppStoreKey } from '@/store/use-app-store-keys'
import {
  readSavedScreenHistory,
  saveScreenHistory,
  serializeScreenHistory
} from './saved-screen-history'
import {
  describeShownScreen,
  restoreScreenPanels,
  restoreScreenTabs
} from './workspace-screen-layout'

/** A screen passed through faster than this is no step, so cycling tabs does not flood history. */
const SETTLE_MS = 400
/** How long Back waits for a paired server to send the tab it should show. */
const TAB_LOAD_MS = 10_000

const SEAM_SCREEN_FIELDS: readonly AppStoreKey[] = [
  'activeView',
  'startPages',
  'activeWorktreeId',
  'activeWorkspaceExecutionHostId',
  'activeGroupIdByWorktree',
  'groupsByWorktree',
  'unifiedTabsByWorktree',
  'sidebarOpen',
  'sidebarBody',
  'rightSidebarOpen',
  'rightSidebarTab',
  'rightSidebarEffectiveTab',
  'worktreeNavHistory',
  'worktreeNavHistoryIndex',
  'isNavigatingHistory'
]

/** After a restart a plugin page can show before its paired server has listed the workspace behind it. */
function whenPageWorkspaceLoads(
  entry: WorktreeNavHistoryPluginPageEntry,
  onSelected: () => void
): () => void {
  if (selectPageWorkspace(entry.workspace)) {
    return () => {}
  }
  const stop = subscribeAppStoreKeys(
    ['worktreesByRepo', 'folderWorkspaces', 'activeView', 'activeWorktreeId'],
    () => {
      const state = useAppStore.getState()
      // The user went on to something else meanwhile.
      const left = state.activeView !== 'plugins' || state.activeWorktreeId !== null
      if (left || selectPageWorkspace(entry.workspace)) {
        stop()
        if (!left) {
          onSelected()
        }
      }
    }
  )
  return stop
}

/** Keeps Back/Forward history on the screens the user stops at, and saves it on this computer. */
export function installWorkspaceScreenRecorder(): () => void {
  const persists = isMainWindow()
  let timer: ReturnType<typeof setTimeout> | null = null
  let shownKey: string | null = null
  let savedText: string | null = null
  // Until the first record after Back/Forward: a split closed since then must not drop Forward.
  let landed = false
  let loading: { entry: WorkspaceScreenEntry; until: number } | null = null

  const stopTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const record = (): void => {
    stopTimer()
    if (!loading) {
      const state = useAppStore.getState()
      const screen = describeShownScreen(state)
      if (screen) {
        state.recordScreenVisit(screen, landed)
      }
      // A start page is its own step, so what the user opens from it is a new one.
      if (screen || selectStartPageShown(state)) {
        landed = false
      }
    }
    if (persists && !useAppStore.getState().appRailPreview) {
      const text = serializeScreenHistory(useAppStore.getState())
      if (text !== savedText) {
        savedText = text
        saveScreenHistory(text)
      }
    }
  }

  const settleLater = (): void => {
    stopTimer()
    timer = setTimeout(record, SETTLE_MS)
  }

  const finishLoading = (): void => {
    if (!loading) {
      return
    }
    const { entry, until } = loading
    const state = useAppStore.getState()
    const left = state.activeView !== 'terminal' || state.activeWorktreeId !== entry.worktreeId
    // Cleared first: restoring writes the store, which calls back here.
    loading = null
    if (!left && Date.now() < until && !restoreScreenTabs(entry)) {
      loading = { entry, until }
    }
  }

  const onChange = (): void => {
    const state = useAppStore.getState()
    if (state.isNavigatingHistory) {
      return
    }
    finishLoading()
    const screen = describeShownScreen(useAppStore.getState())
    const key = screen && getHistoryEntryKey(screen)
    if (key !== shownKey || timer === null) {
      shownKey = key
      settleLater()
    }
  }

  let stopWaiting = (): void => {}
  const saved = persists ? readSavedScreenHistory() : null
  if (saved) {
    useAppStore.getState().hydrateNavHistory(saved)
    const state = useAppStore.getState()
    const current = state.worktreeNavHistory[state.worktreeNavHistoryIndex]
    // Orca reopens the workspace and its tabs itself, but not a bot page's panel and open item.
    if (isScreenEntry(current) && current.worktreeId === state.activeWorktreeId) {
      restoreScreenPanels(current)
    } else if (
      typeof current === 'object' &&
      current.kind === 'page' &&
      current.view === state.activeView
    ) {
      showViewPlaces(current.places)
    } else if (
      typeof current === 'object' &&
      current.kind === 'plugin-page' &&
      state.activeView === 'plugins'
    ) {
      const places = current.places ?? {}
      showViewPlaces(places)
      stopWaiting = whenPageWorkspaceLoads(current, () => showViewPlaces(places))
    }
  }
  setWorktreeNavScreenHooks({
    capture: (asUpdate = false) => {
      if (timer !== null) {
        landed ||= asUpdate
        record()
      }
    },
    land: () => {
      landed = true
    },
    restore: (entry) => {
      restoreScreenPanels(entry)
      loading = restoreScreenTabs(entry) ? null : { entry, until: Date.now() + TAB_LOAD_MS }
    }
  })
  const unsubscribes = [
    subscribeAppStoreKeys(SEAM_SCREEN_FIELDS, onChange),
    subscribeOpenBotItems(onChange),
    subscribeViewPlaces(onChange)
  ]
  settleLater()
  return () => {
    stopTimer()
    stopWaiting()
    setWorktreeNavScreenHooks(null)
    unsubscribes.forEach((unsubscribe) => unsubscribe())
  }
}
