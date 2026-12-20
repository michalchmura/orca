import { previewWorkspaceHistory } from './app-rail-preview-history'
import type { StateCreator } from 'zustand'
import type { AppState } from '../../types'
import { isPersonWorkspaceKey } from '../../../../../shared/workspace/identity/person-workspace-key'
import { isAutomationsHistoryEntry } from './automations-page-location'
import type { WindowOwnershipSnapshot as OwnershipSnap } from '../../../../../shared/window-ownership/window-claims'
import { isLiveWorkspaceHistoryEntry } from './workspace-navigation-live-entry'
import {
  isScreenEntry,
  recordPage,
  recordWorkspaceScreen,
  screenTabClosed,
  type WorkspaceScreenEntry
} from './workspace-screen-entry'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { leaveSettingsThen } from '../../../components/settings/page/settings-leave-guard'

import {
  getHistoryEntryKey,
  historyEntryWorkspaceId,
  isEntryOfView,
  isViewEntry,
  type WorktreeNavHistoryEntry,
  type WorktreeNavHistoryPageEntry,
  type WorktreeNavHistorySimpleViewEntry,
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

  recordWorktreeVisit: (worktreeId: string) => void
  recordViewVisit: (entry: WorktreeNavHistoryViewEntry) => void
  /** `landed`: the first record after Back/Forward, which updates that step instead of adding one. */
  recordScreenVisit: (
    screen: WorkspaceScreenEntry | WorktreeNavHistoryPageEntry,
    landed: boolean
  ) => void
  /** Puts back the history saved on this computer, unless this session already made its own. */
  hydrateNavHistory: (
    saved: Pick<AppState, 'worktreeNavHistory' | 'worktreeNavHistoryIndex'>
  ) => void
  goBackWorktree: () => void
  goForwardWorktree: () => void
}

type ActivateFn = (worktreeId: string, hostId?: ExecutionHostId) => unknown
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
  return getHistoryEntryKey(a) === getHistoryEntryKey(b)
}

type WorkspaceCatalog = Pick<AppState, 'folderWorkspaces' | 'worktreesByRepo'>

export function isLiveEntry(
  entry: WorktreeNavHistoryEntry,
  state: WorkspaceCatalog & Partial<Pick<AppState, 'settings'>>,
  snap?: OwnershipSnap
): boolean {
  if (entry === 'skills') {
    return state.settings?.skillsPageAvailable === true
  }
  return isViewEntry(entry) || isLiveWorkspaceHistoryEntry(entry, state, snap)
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
export function appendWorkspaceVisit(state: AppState, id: string): Partial<AppState> | null {
  const next = appendHistoryEntry(state, id)
  const preview = state.appRailPreview && previewWorkspaceHistory(state, id, appendHistoryEntry)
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
  // Re-opening the shown workspace is no step; the recorder adds one when its tab changes.
  if (
    typeof entry === 'string' &&
    (historyEntryWorkspaceId(current) === entry || isEntryOfView(current, entry))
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
export function findLastVisitedLiveWorkspaceId(
  history: readonly WorktreeNavHistoryEntry[],
  index: number,
  catalog: WorkspaceCatalog
): string | null {
  for (let i = index; i >= 0; i--) {
    const workspaceId = historyEntryWorkspaceId(history[i])
    if (workspaceId !== null && isLiveEntry(workspaceId, catalog)) {
      return workspaceId
    }
  }
  return null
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

/** Index to park on after closing `view`'s page: the nearest live prior entry, or the current index when there is none. */
export function rewindHistoryIndexPastView(
  state: AppState,
  view: WorktreeNavHistorySimpleViewEntry
): number {
  // Why: Automations records one entry per sub-page; closing the page leaves all of them behind.
  const isView = (entry?: WorktreeNavHistoryEntry): boolean =>
    view === 'automations' ? isAutomationsHistoryEntry(entry) : isEntryOfView(entry, view)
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

  recordWorktreeVisit: (id) => set((s) => appendWorkspaceVisit(s, id) ?? s),
  recordViewVisit: (entry) => set((s) => appendHistoryEntry(s, entry)),
  recordScreenVisit: (screen, landed) =>
    set((s) =>
      screen.kind === 'page'
        ? recordPage(s, screen, appendHistoryEntry, landed)
        : recordWorkspaceScreen(s, screen, s, appendHistoryEntry, landed)
    ),
  hydrateNavHistory: (saved) => set((s) => (s.worktreeNavHistory.length <= 1 ? saved : s)),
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
      const workspaceId = typeof targetEntry === 'object' ? targetEntry.worktreeId : targetEntry
      // Why: `false` is the activator's only failure signal — advance the index only on success.
      if (activator(workspaceId, screen?.hostId ?? undefined) !== false) {
        const preview = previewWorkspaceHistory(get(), workspaceId, direction, targetIndex)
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
