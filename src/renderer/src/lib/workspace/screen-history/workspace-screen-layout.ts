import { readBots } from '@/lib/bot-catalog'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import { activateWorkspaceTab } from '@/lib/keyboard/tab-number-shortcuts'
import { selectWorktreeCreationSurfaceShown } from '@/lib/workspace/creation/worktree-creation-surface'
import { findBotByWorkspace } from '@/lib/bots/workspaces/bot-workspace'
import { readOpenBotItem, showBotItem } from '@/components/bots/items/use-bot-item-walk'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import type {
  WorktreeNavHistoryEntry,
  WorktreeNavHistoryPageEntry,
  WorktreeNavHistoryPluginPageEntry
} from '@/store/slices/ui/workspace-navigation-history'
import { selectOpenPluginPage } from '@/store/open-plugin-page'
import { readViewPlaces, showViewPlaces } from '@/store/navigation/view-places'
import {
  findScreenTab,
  isScreenEntry,
  type ScreenTabRef,
  type WorkspaceScreenEntry
} from '@/store/slices/ui/workspace-screen-entry'
import type { AppState } from '@/store/types'
import { botOfHomeWorkspace } from '#shared/bots/workspaces/bot-homes'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'

/** The right panel's item memory for the bot or group whose page `worktreeId` is. */
function botPanelKey(worktreeId: string): string | null {
  const bot = findBotByWorkspace(readBots(), worktreeId)
  if (bot) {
    return botRefKey(bot)
  }
  const group = botOfHomeWorkspace(readBotGroups(), worktreeId)
  return group ? `group:${botRefKey(group)}` : null
}

const tabRef = ({ id, contentType, entityId }: Tab): ScreenTabRef => ({ id, contentType, entityId })

const currentEntry = (state: AppState): WorktreeNavHistoryEntry | undefined =>
  state.worktreeNavHistory[state.worktreeNavHistoryIndex]

const isTaskDetail = (entry: WorktreeNavHistoryEntry | undefined): boolean =>
  typeof entry === 'object' && entry.kind === 'task-detail'

function describePage(
  state: AppState,
  view: WorktreeNavHistoryPageEntry['view']
): WorktreeNavHistoryPageEntry | WorktreeNavHistoryPluginPageEntry {
  const places = readViewPlaces(view)
  const pluginPage = selectOpenPluginPage(state)
  if (!pluginPage) {
    return { kind: 'page', view, places }
  }
  const { tabKey, title, pluginName } = pluginPage
  return {
    kind: 'plugin-page',
    tabKey,
    title,
    pluginName,
    ...(state.activeWorktreeId
      ? {
          workspace: {
            id: state.activeWorktreeId,
            hostId: state.activeWorkspaceExecutionHostId
          }
        }
      : {}),
    places
  }
}

/** The screen shown now; null where history records nothing or the page records itself. */
export function describeShownScreen(
  state: AppState
): WorkspaceScreenEntry | WorktreeNavHistoryPageEntry | WorktreeNavHistoryPluginPageEntry | null {
  if (state.appRailPreview || selectWorktreeCreationSurfaceShown(state)) {
    return null
  }
  switch (state.activeView) {
    case 'automations':
      return null
    case 'tasks':
      // An open task is its own entry, recorded as it opens.
      return isTaskDetail(currentEntry(state)) ? null : describePage(state, 'tasks')
    case 'artifacts':
    case 'skills':
    case 'settings':
    case 'activity':
    case 'space':
    case 'mobile':
    case 'plugins':
      return describePage(state, state.activeView)
    case 'terminal':
      break
  }
  const worktreeId = state.activeWorktreeId
  if (!worktreeId) {
    return null
  }
  const focused = selectActiveTabForWorktree(state, worktreeId)
  const shownIds = new Set((state.groupsByWorktree[worktreeId] ?? []).map((g) => g.activeTabId))
  const botPanel = botPanelKey(worktreeId)
  const current = currentEntry(state)
  return {
    kind: 'workspace-screen',
    worktreeId,
    hostId: state.activeWorkspaceExecutionHostId,
    tab: focused && tabRef(focused),
    otherTabs: (state.unifiedTabsByWorktree[worktreeId] ?? [])
      .filter((tab) => shownIds.has(tab.id) && tab.id !== focused?.id)
      .map(tabRef),
    sidebarOpen: state.sidebarOpen,
    sidebarBody: state.sidebarBody ?? 'workspaces',
    rightSidebarOpen: state.rightSidebarOpen,
    // The panel on screen: a page without the stored tab shows another one.
    rightSidebarTab:
      state.rightSidebarEffectiveTab ??
      // Not mounted yet, so not a change of panel either.
      (isScreenEntry(current) && current.worktreeId === worktreeId
        ? current.rightSidebarTab
        : state.rightSidebarTab),
    botPanel,
    botItem: botPanel && readOpenBotItem(botPanel),
    places: state.rightSidebarOpen ? readViewPlaces('terminal') : {}
  }
}

/** Sidebars and the open item, after the entry's workspace became active. */
export function restoreScreenPanels(entry: WorkspaceScreenEntry): void {
  const store = useAppStore.getState()
  store.setSidebarBody(entry.sidebarBody)
  store.setSidebarOpen(entry.sidebarOpen)
  // A route request, so a bot page's remembered panel does not override it.
  store.setRightSidebarTab(entry.rightSidebarTab)
  store.setRightSidebarOpen(entry.rightSidebarOpen)
  if (entry.botPanel) {
    showBotItem(entry.botPanel, entry.botItem)
  }
  showViewPlaces(entry.places)
}

/** Puts each split back on its tab, then focuses the one that was focused; false while tabs still load. */
export function restoreScreenTabs(entry: WorkspaceScreenEntry): boolean {
  const { worktreeId } = entry
  if (!entry.tab) {
    return true
  }
  const focused = findScreenTab(useAppStore.getState(), worktreeId, entry.tab)
  if (focused === undefined) {
    return false
  }
  for (const ref of entry.otherTabs) {
    const state = useAppStore.getState()
    const tab = findScreenTab(state, worktreeId, ref)
    const group = state.groupsByWorktree[worktreeId]?.find((each) => each.id === tab?.groupId)
    if (tab && group && group.activeTabId !== tab.id) {
      state.activateTab(tab.id, { worktreeId, preservePreview: true, recordFocus: false })
    }
  }
  if (
    focused &&
    selectActiveTabForWorktree(useAppStore.getState(), worktreeId)?.id !== focused.id
  ) {
    activateWorkspaceTab(focused)
  }
  return true
}
