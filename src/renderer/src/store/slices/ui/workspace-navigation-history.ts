import { isStartPageHandingOver, shownStartPage } from './start-page-state'
import { previewWorkspaceHistory } from './app-rail-preview-history'
import type { StateCreator } from 'zustand'
import type { AppState } from '../../types'
import { isPluginContentSwitchedOff } from '#shared/plugins/plugin-system-settings'
import { isPersonWorkspaceKey } from '#shared/workspace/identity/person-workspace-key'
import { isAutomationsHistoryEntry } from './automations-page-location'
import type { WindowOwnershipSnapshot as OwnershipSnap } from '#shared/window-ownership/window-claims'
import type { ExecutionHostId } from '#shared/execution-host/execution-host'
import {
  isLiveWorkspaceHistoryEntry,
  type WorkspaceNavigationCatalog
} from './workspace-navigation-live-entry'
import {
  isSamePage,
  isScreenEntry,
  recordPage,
  recordWorkspaceScreen,
  screenTabClosed,
  type WorkspaceScreenEntry
} from './workspace-screen-entry'
import { leaveSettingsThen } from '../../../components/settings/page/settings-leave-guard'
import {
  readWorkspaceHistoryEntry,
  workspaceEntryText,
  workspaceHistoryEntry,
  workspaceHistoryEntryMatches
} from './workspace-navigation-workspace-entry'

import {
  getHistoryEntryKey,
  historyEntryWorkspaceId,
  isEntryOfView,
  isViewEntry,
  type WorktreeNavHistoryEntry,
  type WorktreeNavHistoryPageEntry,
  type WorktreeNavHistoryPluginPageEntry,
  type WorktreeNavHistorySimpleViewEntry,
  type WorktreeNavHistoryTaskDetailEntry,
  type WorktreeNavHistoryViewEntry
} from './workspace-navigation-entry'

export {
  getHistoryEntryKey,
  historyEntryWorkspaceId,
  isEntryOfView,
  isViewEntry,
  type WorktreeNavHistoryAutomationsPageEntry,
  type WorktreeNavHistoryEntry,
  type WorktreeNavHistoryPageEntry,
  type WorktreeNavHistoryPluginPageEntry,
  type WorktreeNavHistorySimpleViewEntry,
  type WorktreeNavHistoryTaskDetailEntry,
  type WorktreeNavHistoryViewEntry
} from './workspace-navigation-entry'

// Why: bound per-session history growth; 50 keeps goBack/goForward's linear scans cheap yet is never hit in normal use.
export const MAX_WORKSPACE_HISTORY = 50

export type WorktreeNavHistorySlice = {
  // Linear history, oldest -> newest.
  worktreeNavHistory: WorktreeNavHistoryEntry[]
  // Index into worktreeNavHistory pointing at the active entry; -1 means empty.
  worktreeNavHistoryIndex: number
  // Why: true during goBack/goForward so recordWorktreeVisit skips re-recording a history-driven navigation.
  isNavigatingHistory: boolean
  /** Tab keys of the plugin pages that can open now; null until the plugin list has loaded. */
  livePluginPages: readonly string[] | null

  recordWorktreeVisit: (worktreeId: string, executionHostId?: ExecutionHostId) => void
  recordViewVisit: (entry: WorktreeNavHistoryViewEntry) => void
  /** `landed`: the first record after Back/Forward, which updates that step instead of adding one. */
  recordScreenVisit: (
    screen: WorkspaceScreenEntry | WorktreeNavHistoryPageEntry | WorktreeNavHistoryPluginPageEntry,
    landed: boolean
  ) => void
  /** Puts back the history saved on this computer, unless this session already made its own. */
  hydrateNavHistory: (
    saved: Pick<AppState, 'worktreeNavHistory' | 'worktreeNavHistoryIndex'>
  ) => void
  goBackWorktree: () => void
  goForwardWorktree: () => void
}

type ActivateFn = (worktreeId: string, executionHostId?: ExecutionHostId) => unknown
type ViewActivateFn = (entry: WorktreeNavHistoryViewEntry) => void
/** The screen recorder: `capture` records the shown screen before it is left, `land` marks the
 *  next one as reached by Back/Forward, `restore` lays one out. */
export type WorktreeNavScreenHooks = {
  capture: (asUpdate?: boolean) => void
  land: () => void
  restore: (entry: WorkspaceScreenEntry) => void
}

// Why: injected via setWorktreeNavActivator to avoid an import cycle (activation imports the store).
let activator: ActivateFn | null = null
let viewActivator: ViewActivateFn | null = null
let screenHooks: WorktreeNavScreenHooks | null = null

export function setWorktreeNavActivator(fn: ActivateFn | null): void {
  activator = fn
}

// Why: injected to avoid an import cycle — the UI slice already depends on this module.
export function setWorktreeNavViewActivator(fn: ViewActivateFn | null): void {
  viewActivator = fn
}

export function setWorktreeNavScreenHooks(hooks: WorktreeNavScreenHooks | null): void {
  screenHooks = hooks
}

/** Records the shown screen now, before something in it changes. */
export function captureShownScreen(): void {
  screenHooks?.capture()
}

/** Records the shown screen now, as a change of the current step. */
export function updateShownStep(): void {
  screenHooks?.capture(true)
}

function isTaskStackEntry(entry: WorktreeNavHistoryEntry): boolean {
  return (
    isEntryOfView(entry, 'tasks') || (typeof entry === 'object' && entry.kind === 'task-detail')
  )
}

function isSameHistoryEntry(
  a: WorktreeNavHistoryEntry | undefined,
  b: WorktreeNavHistoryEntry
): boolean {
  // Skips building keys for workspaces: Back/Forward availability is checked on every store update.
  if (typeof a !== 'object' || typeof b === 'string') {
    return a === b
  }
  if (a.kind !== b.kind) {
    return false
  }
  return getHistoryEntryKey(a) === getHistoryEntryKey(b)
}

type HistoryStep = Pick<AppState, 'worktreeNavHistory' | 'worktreeNavHistoryIndex'>

/** Whether both stand on one step. Its entry is replaced as the screen settles, so never compare entries. */
export function isSameHistoryStep(a: HistoryStep, b: HistoryStep): boolean {
  const workspace = ({ worktreeNavHistory, worktreeNavHistoryIndex }: HistoryStep) =>
    historyEntryWorkspaceId(worktreeNavHistory[worktreeNavHistoryIndex])
  return a.worktreeNavHistoryIndex === b.worktreeNavHistoryIndex && workspace(a) === workspace(b)
}

export function isLiveEntry(
  entry: WorktreeNavHistoryEntry,
  state: WorkspaceNavigationCatalog &
    Partial<
      Pick<AppState, 'settings' | 'startPages' | 'pendingWorktreeCreations' | 'livePluginPages'>
    >,
  snap?: OwnershipSnap
): boolean {
  if (typeof entry === 'object' && entry.kind === 'start-page') {
    const page = state.startPages?.find(({ id }) => id === entry.id)
    return (
      page !== undefined &&
      state.settings?.experimentalUnifiedSidebar === true &&
      !isStartPageHandingOver(page, state.pendingWorktreeCreations ?? {})
    )
  }
  if (typeof entry === 'object' && entry.kind === 'plugin-page') {
    // The loaded list decides: a plugin a team requires runs even while it is in `disabledPlugins`.
    return state.livePluginPages
      ? state.settings?.pluginSystemEnabled !== false &&
          state.livePluginPages.includes(entry.tabKey)
      : !isPluginContentSwitchedOff(state.settings ?? undefined, entry.tabKey)
  }
  if (entry === 'skills') {
    return state.settings?.skillsPageAvailable === true
  }
  return isViewEntry(entry) || isLiveWorkspaceHistoryEntry(entry, state, snap)
}

/** The view that shows `entry`. */
export function viewOfHistoryEntry(entry: WorktreeNavHistoryEntry): AppState['activeView'] {
  if (!isViewEntry(entry)) {
    return 'terminal'
  }
  if (typeof entry === 'string') {
    return entry
  }
  switch (entry.kind) {
    case 'start-page':
      return 'terminal'
    case 'task-detail':
      return 'tasks'
    case 'automations-page':
      return 'automations'
    case 'plugin-page':
      return 'plugins'
    case 'page':
      return entry.view
  }
}

/** Back/Forward may stop here: it still exists and is not the screen already shown. */
function isNavigableEntry(
  entry: WorktreeNavHistoryEntry,
  state: AppState,
  snap?: OwnershipSnap
): boolean {
  return (
    isLiveEntry(entry, state, snap) &&
    !(isScreenEntry(entry) && screenTabClosed(entry, state)) &&
    !isSameHistoryEntry(state.worktreeNavHistory[state.worktreeNavHistoryIndex], entry)
  )
}

// A duplicate returns the whole state, which would overwrite the activation's other changes.
export function appendWorkspaceVisit(
  state: AppState,
  id: string,
  executionHostId?: ExecutionHostId | null
): Partial<AppState> | null {
  const current = state.worktreeNavHistory[state.worktreeNavHistoryIndex]
  // A restored entry can predate the row that spells its host.
  // Re-opening the shown workspace is no step; the recorder adds one when its tab changes.
  const isShown = workspaceHistoryEntryMatches(state, current, id, executionHostId)
  const visit =
    isShown && typeof current === 'string'
      ? current
      : workspaceHistoryEntry(state, id, executionHostId)
  const next = isShown ? state : appendHistoryEntry(state, visit)
  const preview = state.appRailPreview && previewWorkspaceHistory(state, visit, appendHistoryEntry)
  const patch = next === state ? null : next
  return preview?.appRailPreview ? { ...patch, ...preview } : patch
}

export function appendHistoryEntry(
  s: { worktreeNavHistory: WorktreeNavHistoryEntry[]; worktreeNavHistoryIndex: number },
  entry: WorktreeNavHistoryEntry
): { worktreeNavHistory: WorktreeNavHistoryEntry[]; worktreeNavHistoryIndex: number } {
  const workspaceId = historyEntryWorkspaceId(entry)
  if (workspaceId !== null && isPersonWorkspaceKey(workspaceId)) {
    return s
  }
  // Why: de-dup only against the current entry so A -> B -> A stays a valid stack.
  const current = s.worktreeNavHistory[s.worktreeNavHistoryIndex]
  if (isSameHistoryEntry(current, entry)) {
    return s
  }
  if (typeof entry === 'string' && isEntryOfView(current, entry)) {
    return s
  }
  // Opened again while it shows; the recorder adds what is open in it.
  if (
    typeof entry === 'object' &&
    entry.kind === 'plugin-page' &&
    !entry.places &&
    isSamePage(current, entry)
  ) {
    return s
  }

  // Truncate forward entries so appending starts a new branch.
  const end = s.worktreeNavHistoryIndex + 1
  const worktreeNavHistory = s.worktreeNavHistory.slice(
    Math.max(0, end + 1 - MAX_WORKSPACE_HISTORY),
    end
  )
  worktreeNavHistory.push(entry)
  return { worktreeNavHistory, worktreeNavHistoryIndex: worktreeNavHistory.length - 1 }
}

/** The most recent still-existing workspace at or before the current history entry, skipping pages. */
export function findLastVisitedLiveWorkspaceEntry(
  history: readonly WorktreeNavHistoryEntry[],
  index: number,
  catalog: WorkspaceNavigationCatalog
): string | null {
  for (let i = index; i >= 0; i--) {
    const entry = history[i]
    if (!isViewEntry(entry) && isLiveEntry(entry, catalog)) {
      return workspaceEntryText(entry)
    }
  }
  return null
}

export function findLastVisitedLiveWorkspaceId(
  history: readonly WorktreeNavHistoryEntry[],
  index: number,
  catalog: WorkspaceNavigationCatalog
): string | null {
  const entry = findLastVisitedLiveWorkspaceEntry(history, index, catalog)
  return entry === null ? null : readWorkspaceHistoryEntry(entry).worktreeId
}

/** Nearest entry to stop at in the `step` direction, skipping repeats of the current one left by a deleted entry between them. */
function findLiveHistoryIndex(state: AppState, step: -1 | 1, snap?: OwnershipSnap): number | null {
  const { worktreeNavHistory: history, worktreeNavHistoryIndex: cursor } = state
  for (let i = cursor + step; i >= 0 && i < history.length; i += step) {
    if (isNavigableEntry(history[i], state, snap)) {
      return i
    }
  }
  return null
}

export function findPrevLiveNonTaskStackHistoryIndex(
  state: AppState,
  snap?: OwnershipSnap
): number | null {
  for (let i = state.worktreeNavHistoryIndex - 1; i >= 0; i--) {
    const entry = state.worktreeNavHistory[i]
    if (!isTaskStackEntry(entry) && isLiveEntry(entry, state, snap)) {
      return i
    }
  }
  return null
}

export function taskHistoryDetail(
  data: AppState['taskPageData']
): WorktreeNavHistoryTaskDetailEntry | null {
  return data.openGitHubWorkItem
    ? ({
        kind: 'task-detail',
        source: 'github',
        workItem: data.openGitHubWorkItem,
        sourceContext: data.openGitHubSourceContext,
        initialTab: data.openGitHubInitialTab
      } as const)
    : data.openGitLabWorkItem
      ? ({
          kind: 'task-detail',
          source: 'gitlab',
          workItem: data.openGitLabWorkItem,
          sourceContext: data.openGitLabSourceContext
        } as const)
      : data.openLinearIssue
        ? ({
            kind: 'task-detail',
            source: 'linear',
            issue: data.openLinearIssue,
            sourceContext: data.openLinearSourceContext
          } as const)
        : data.openJiraIssue
          ? ({
              kind: 'task-detail',
              source: 'jira',
              issue: data.openJiraIssue,
              sourceContext: data.openJiraSourceContext
            } as const)
          : null
}

/** Escape reveals the opener, which may be ahead of the composer after Back. */
export function historyIndexAfterLeavingStartPage(
  state: AppState,
  view: AppState['activeView']
): number {
  const { worktreeNavHistory: history, worktreeNavHistoryIndex: cursor } = state
  const current = history[cursor]
  if (state.isNavigatingHistory || typeof current !== 'object' || current.kind !== 'start-page') {
    return cursor
  }
  const openerPage = state.startPages.find(({ id }) => id === current.id)?.returnToPluginPage
  const matches = (entry: WorktreeNavHistoryEntry): boolean => {
    if (view === 'terminal') {
      return workspaceHistoryEntryMatches(
        state,
        entry,
        state.activeWorktreeId,
        state.activeWorkspaceExecutionHostId
      )
    }
    if (view === 'tasks') {
      const detail = taskHistoryDetail(state.taskPageData)
      return detail ? isSameHistoryEntry(entry, detail) : isEntryOfView(entry, 'tasks')
    }
    if (view === 'plugins') {
      return openerPage === undefined
        ? isEntryOfView(entry, 'plugins')
        : typeof entry === 'object' && entry.kind === 'plugin-page' && entry.tabKey === openerPage
    }
    return view === 'automations' ? isAutomationsHistoryEntry(entry) : isEntryOfView(entry, view)
  }
  for (let distance = 1; distance < history.length; distance++) {
    if (cursor >= distance && matches(history[cursor - distance])) {
      return cursor - distance
    }
    if (cursor + distance < history.length && matches(history[cursor + distance])) {
      return cursor + distance
    }
  }
  return cursor
}

/** Nearest live history entry matching what `'terminal'` shows (a shown start page, else the active workspace). */
export function findLiveTerminalHistoryIndex(
  state: AppState,
  cursor = state.worktreeNavHistoryIndex
): number | null {
  const { worktreeNavHistory: history } = state
  const shown =
    state.settings?.experimentalUnifiedSidebar === true
      ? shownStartPage(state.startPages)
      : undefined
  if (history.length === 0 || (!shown && state.activeWorktreeId === null)) {
    return null
  }
  const matches = (entry: WorktreeNavHistoryEntry): boolean =>
    (shown
      ? typeof entry === 'object' && entry.kind === 'start-page' && entry.id === shown.id
      : workspaceHistoryEntryMatches(
          state,
          entry,
          state.activeWorktreeId,
          state.activeWorkspaceExecutionHostId
        )) && isLiveEntry(entry, state)
  const origin = Math.min(Math.max(cursor, 0), history.length - 1)
  const maxDistance = Math.max(origin, history.length - 1 - origin)
  for (let d = 0; d <= maxDistance; d++) {
    if (origin >= d && matches(history[origin - d])) {
      return origin - d
    }
    if (d > 0 && origin + d < history.length && matches(history[origin + d])) {
      return origin + d
    }
  }
  return null
}

/** Index to park on after closing `view`'s page: the nearest live prior entry, or the current index when there is none. */
export function rewindHistoryIndexPastView(
  state: AppState,
  view: WorktreeNavHistorySimpleViewEntry
): number {
  // Why: Automations records one entry per sub-page; closing the page leaves all of them behind.
  const isView = (entry?: WorktreeNavHistoryEntry): boolean =>
    view === 'automations'
      ? isAutomationsHistoryEntry(entry)
      : view === 'plugins'
        ? entry !== undefined && viewOfHistoryEntry(entry) === view
        : isEntryOfView(entry, view)
  if (!isView(state.worktreeNavHistory[state.worktreeNavHistoryIndex])) {
    return state.worktreeNavHistoryIndex
  }
  for (let i = state.worktreeNavHistoryIndex - 1; i >= 0; i--) {
    const entry = state.worktreeNavHistory[i]
    if (!isView(entry) && isLiveEntry(entry, state)) {
      return i
    }
  }
  return state.worktreeNavHistoryIndex
}

export function canGoBackWorktreeHistory(state: AppState, snap?: OwnershipSnap): boolean {
  return findLiveHistoryIndex(state, -1, snap) !== null
}

export function canGoForwardWorktreeHistory(state: AppState, snap?: OwnershipSnap): boolean {
  return findLiveHistoryIndex(state, 1, snap) !== null
}

export const createWorktreeNavHistorySlice: StateCreator<
  AppState,
  [],
  [],
  WorktreeNavHistorySlice
> = (set, get) => ({
  worktreeNavHistory: [],
  worktreeNavHistoryIndex: -1,
  isNavigatingHistory: false,
  livePluginPages: null,

  recordWorktreeVisit: (id, executionHostId) =>
    set((s) => appendWorkspaceVisit(s, id, executionHostId) ?? s),
  recordViewVisit: (entry) => set((s) => appendHistoryEntry(s, entry)),
  recordScreenVisit: (screen, landed) =>
    set((s) =>
      isScreenEntry(screen)
        ? recordWorkspaceScreen(s, screen, s, appendHistoryEntry, landed)
        : recordPage(s, screen, appendHistoryEntry, landed)
    ),
  hydrateNavHistory: (saved) =>
    set((s) => {
      const [first, second] = s.worktreeNavHistory
      // A page this window was opened for stays the open one.
      return second !== undefined
        ? s
        : typeof first === 'object' && first.kind === 'plugin-page'
          ? appendHistoryEntry(saved, first)
          : saved
    }),
  goBackWorktree: () => navigateAfterSettings(get, set, 'back'),
  goForwardWorktree: () => navigateAfterSettings(get, set, 'forward')
})

function navigateAfterSettings(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  direction: 'back' | 'forward'
): void {
  void leaveSettingsThen(
    () => get().activeView === 'settings',
    () => {
      screenHooks?.capture()
      navigateToIndex(get, set, direction)
    }
  )
}

function navigateToIndex(
  get: () => AppState,
  set: (partial: Partial<AppState>) => void,
  direction: 'back' | 'forward'
): void {
  const state = get()
  const atBound =
    direction === 'back'
      ? state.worktreeNavHistoryIndex <= 0
      : state.worktreeNavHistoryIndex >= state.worktreeNavHistory.length - 1
  if (atBound) {
    return
  }
  const targetIndex = findLiveHistoryIndex(state, direction === 'back' ? -1 : 1)
  if (targetIndex === null) {
    return
  }
  const targetEntry = state.worktreeNavHistory[targetIndex]

  // Why: capture-and-restore (not force false) so re-entrant navigation doesn't clobber the flag.
  const prevNavigating = get().isNavigatingHistory
  set({ isNavigatingHistory: true } as Partial<AppState>)
  try {
    if (isViewEntry(targetEntry)) {
      if (!viewActivator) {
        // Why: warn (not a silent no-op) so a page-entry chord isn't a broken-looking no-op.
        console.warn(
          `go${direction === 'back' ? 'Back' : 'Forward'}Worktree: view activator not registered`
        )
        return
      }
      // Why: use setActiveView (not open*Page) so replay doesn't mutate previousViewBefore* or fire page-open side effects.
      viewActivator(targetEntry)
      set({ worktreeNavHistoryIndex: targetIndex })
      screenHooks?.land()
    } else {
      if (!activator) {
        // Why: warn (not a silent no-op) so a missing activator is diagnosable.
        console.warn(
          `go${direction === 'back' ? 'Back' : 'Forward'}Worktree called before worktree activator was registered`
        )
        return
      }
      const screen = typeof targetEntry === 'object' ? targetEntry : null
      const { worktreeId, executionHostId } = readWorkspaceHistoryEntry(targetEntry)
      // Why: `false` is the activator's only failure signal — advance the index only on success.
      if (activator(worktreeId, executionHostId) !== false) {
        const visit = workspaceHistoryEntry(get(), worktreeId, executionHostId)
        const preview = previewWorkspaceHistory(get(), visit, direction, targetIndex)
        set({ worktreeNavHistoryIndex: targetIndex, ...preview })
        screenHooks?.land()
        if (screen) {
          screenHooks?.restore(screen)
        }
      }
    }
  } finally {
    set({ isNavigatingHistory: prevNavigating } as Partial<AppState>)
  }
}
