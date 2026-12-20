import type { AppState } from '../../types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { ActiveRightSidebarTab } from '../../../../../shared/ui-chrome/ui-chrome-types'
import { sameViewPlaces, type ViewPlaces } from '../../navigation/view-places'
import type {
  WorktreeNavHistoryEntry,
  WorktreeNavHistoryPageEntry,
  WorktreeNavHistoryPluginPageEntry
} from './workspace-navigation-entry'
import { readWorkspaceHistoryEntry } from './workspace-navigation-workspace-entry'

export type ScreenTabRef = Pick<Tab, 'id' | 'contentType' | 'entityId'>

/** A workspace as it was viewed. References only, never content: it is saved on this computer. */
export type WorkspaceScreenEntry = {
  kind: 'workspace-screen'
  worktreeId: string
  hostId: ExecutionHostId | null
  /** The focused split's tab; null when the workspace showed none. */
  tab: ScreenTabRef | null
  /** The tabs the other splits showed. */
  otherTabs: ScreenTabRef[]
  sidebarOpen: boolean
  sidebarBody: AppState['sidebarBody']
  rightSidebarOpen: boolean
  rightSidebarTab: ActiveRightSidebarTab
  /** The bot or group whose right panel showed; null elsewhere, and until the bot list loads. */
  botPanel: string | null
  /** The item open in it; null is its list. */
  botItem: string | null
  /** What else was open in the right panel, such as a plugin's own step. */
  places: ViewPlaces
}

export type ScreenTabsState = Pick<AppState, 'unifiedTabsByWorktree'>
type History = Pick<AppState, 'worktreeNavHistory' | 'worktreeNavHistoryIndex'>

export function isScreenEntry(entry: unknown): entry is WorkspaceScreenEntry {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    'kind' in entry &&
    entry.kind === 'workspace-screen'
  )
}

export function sortedPlaces(places: ViewPlaces): [string, string | null][] {
  return Object.entries(places).sort(([a], [b]) => (a < b ? -1 : 1))
}

/** Moving focus between visible splits is the same screen, so order and focus are left out. */
function screenTabsKey(entry: WorkspaceScreenEntry): string {
  const tabs = [...(entry.tab ? [entry.tab] : []), ...entry.otherTabs].map((tab) => tab.id).sort()
  return JSON.stringify([entry.worktreeId, entry.hostId, tabs])
}

export function screenEntryKey(entry: WorkspaceScreenEntry): string {
  const panel = entry.rightSidebarOpen ? entry.rightSidebarTab : null
  return `screen:${screenTabsKey(entry)}:${JSON.stringify([entry.sidebarBody, panel, entry.botItem, sortedPlaces(entry.places)])}`
}

/** Opening or closing a sidebar is the same step; showing something else in it is not. */
function isSameScreenStep(a: WorkspaceScreenEntry, b: WorkspaceScreenEntry): boolean {
  return (
    screenTabsKey(a) === screenTabsKey(b) &&
    a.sidebarBody === b.sidebarBody &&
    a.botItem === b.botItem &&
    !(a.rightSidebarOpen && b.rightSidebarOpen && a.rightSidebarTab !== b.rightSidebarTab) &&
    sameViewPlaces(a.places, b.places)
  )
}

/** undefined while the workspace's tabs are still loading, e.g. from a paired server. */
export function findScreenTab(
  state: ScreenTabsState,
  worktreeId: string,
  ref: ScreenTabRef
): Tab | null | undefined {
  if (!Object.hasOwn(state.unifiedTabsByWorktree, worktreeId)) {
    return undefined
  }
  const tabs = state.unifiedTabsByWorktree[worktreeId]
  return (
    tabs.find((tab) => tab.id === ref.id) ??
    // A chat or file keeps its identity when its tab is recreated.
    tabs.find((tab) => tab.contentType === ref.contentType && tab.entityId === ref.entityId) ??
    null
  )
}

export function screenTabClosed(entry: WorkspaceScreenEntry, state: ScreenTabsState): boolean {
  return entry.tab !== null && findScreenTab(state, entry.worktreeId, entry.tab) === null
}

function anyScreenTabClosed(entry: WorkspaceScreenEntry, state: ScreenTabsState): boolean {
  return (
    screenTabClosed(entry, state) ||
    entry.otherTabs.some((tab) => findScreenTab(state, entry.worktreeId, tab) === null)
  )
}

function replaceAt(history: History, index: number, entry: WorktreeNavHistoryEntry): History {
  const worktreeNavHistory = history.worktreeNavHistory.slice()
  worktreeNavHistory[index] = entry
  return { worktreeNavHistory, worktreeNavHistoryIndex: index }
}

/** Places of parts that are not mounted now stay as they were, for the next visit. */
function replaceChanged<T extends WorkspaceScreenEntry | PageStep>(
  history: History,
  index: number,
  current: T,
  shown: T
): History {
  const next = { ...shown, places: { ...current.places, ...shown.places } }
  return JSON.stringify(current) === JSON.stringify(next)
    ? history
    : replaceAt(history, index, next)
}

function showsSameWorkspace(
  entry: WorktreeNavHistoryEntry | undefined,
  screen: WorkspaceScreenEntry
): boolean {
  return isScreenEntry(entry)
    ? entry.worktreeId === screen.worktreeId && entry.hostId === screen.hostId
    : typeof entry === 'string' && readWorkspaceHistoryEntry(entry).worktreeId === screen.worktreeId
}

/**
 * Where the shown workspace screen goes in history: onto the current entry while it is the same
 * screen (layout changes), its tab was closed, or Back/Forward just `landed` on it; back one step
 * when a page over it closed; else a new step that drops Forward.
 */
export function recordWorkspaceScreen(
  history: History,
  shown: WorkspaceScreenEntry,
  state: ScreenTabsState,
  append: (history: History, entry: WorktreeNavHistoryEntry) => History,
  landed = false
): History {
  const index = history.worktreeNavHistoryIndex
  const current = history.worktreeNavHistory[index]
  // At startup the workspace shows before the bot list says whose page it is.
  const screen =
    shown.botPanel === null && isScreenEntry(current) && showsSameWorkspace(current, shown)
      ? { ...shown, botPanel: current.botPanel, botItem: current.botItem }
      : shown
  if (showsSameWorkspace(current, screen)) {
    if (!isScreenEntry(current)) {
      return replaceAt(history, index, screen)
    }
    if (screen.tab === null && !Object.hasOwn(state.unifiedTabsByWorktree, screen.worktreeId)) {
      return history
    }
    const continues =
      landed ||
      current.tab === null ||
      isSameScreenStep(current, screen) ||
      anyScreenTabClosed(current, state)
    if (continues) {
      return replaceChanged(history, index, current, screen)
    }
    return append(history, screen)
  }
  const previous = history.worktreeNavHistory[index - 1]
  if (
    (current === 'plugins' || isPageStep(current)) &&
    showsSameWorkspace(previous, screen) &&
    (!isScreenEntry(previous) || screenTabsKey(previous) === screenTabsKey(screen))
  ) {
    return replaceAt(history, index - 1, screen)
  }
  return append(history, screen)
}

type PageStep = WorktreeNavHistoryPageEntry | WorktreeNavHistoryPluginPageEntry

/** The page counterpart of {@link recordWorkspaceScreen}. */
export function recordPage(
  history: History,
  shown: PageStep,
  append: (history: History, entry: WorktreeNavHistoryEntry) => History,
  landed = false
): History {
  const index = history.worktreeNavHistoryIndex
  const current = history.worktreeNavHistory[index]
  const places = shown.places ?? {}
  // At startup the page shows before the workspace behind it is known.
  const page =
    shown.kind === 'plugin-page' &&
    !shown.workspace &&
    isSamePage(current, shown) &&
    current.kind === 'plugin-page' &&
    current.workspace
      ? { ...shown, workspace: current.workspace }
      : shown
  if (page.kind === 'page' && current === page.view) {
    return replaceAt(history, index, page)
  }
  if (
    isSamePage(current, page) &&
    (landed || !current.places || sameViewPlaces(current.places, places))
  ) {
    return replaceChanged(history, index, current, page)
  }
  const previous = history.worktreeNavHistory[index - 1]
  if (
    isPageStep(current) &&
    !isSamePage(current, page) &&
    isSamePage(previous, page) &&
    sameViewPlaces(previous.places ?? {}, places)
  ) {
    return replaceChanged(history, index - 1, previous, page)
  }
  return append(history, page)
}

function isPageStep(entry: WorktreeNavHistoryEntry | undefined): entry is PageStep {
  return typeof entry === 'object' && (entry.kind === 'page' || entry.kind === 'plugin-page')
}

export function isSamePage(
  entry: WorktreeNavHistoryEntry | undefined,
  page: PageStep
): entry is PageStep {
  return (
    isPageStep(entry) &&
    (entry.kind === 'page'
      ? page.kind === 'page' && entry.view === page.view
      : page.kind === 'plugin-page' && entry.tabKey === page.tabKey)
  )
}
