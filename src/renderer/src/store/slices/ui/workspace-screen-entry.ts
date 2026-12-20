import type { AppState } from '../../types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { ActiveRightSidebarTab } from '../../../../../shared/ui-chrome/ui-chrome-types'
import type { WorktreeNavHistoryEntry } from './workspace-navigation-entry'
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

/** Moving focus between visible splits is the same screen, so order and focus are left out. */
export function screenEntryKey(entry: WorkspaceScreenEntry): string {
  const tabs = [...(entry.tab ? [entry.tab] : []), ...entry.otherTabs].map((tab) => tab.id).sort()
  return `screen:${JSON.stringify([entry.worktreeId, entry.hostId, tabs])}`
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
      screenEntryKey(current) === screenEntryKey(screen) ||
      anyScreenTabClosed(current, state)
    if (continues) {
      return JSON.stringify(current) === JSON.stringify(screen)
        ? history
        : replaceAt(history, index, screen)
    }
    return append(history, screen)
  }
  const previous = history.worktreeNavHistory[index - 1]
  if (
    (current === 'plugins' ||
      (typeof current === 'object' &&
        (current.kind === 'page' || current.kind === 'plugin-page'))) &&
    showsSameWorkspace(previous, screen) &&
    (!isScreenEntry(previous) || screenEntryKey(previous) === screenEntryKey(screen))
  ) {
    return replaceAt(history, index - 1, screen)
  }
  return append(history, screen)
}
