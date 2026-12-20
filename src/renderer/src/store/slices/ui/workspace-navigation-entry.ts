import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { JiraIssue } from '../../../../../shared/jira/jira-types'
import type { LinearIssue } from '../../../../../shared/linear/issue-types'
import type { GitLabWorkItem } from '../../../../../shared/gitlab/gitlab-types'
import type { TopLevelView } from '../../../../../shared/ui-chrome/ui-chrome-types'
import {
  getTaskSourceCacheScope,
  type TaskSourceContext
} from '../../../../../shared/work-items/task-source-context'
import {
  automationsPageLocationKey,
  type AutomationsPageLocation
} from './automations-page-location'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { ViewPlaces } from '../../navigation/view-places'
import { readWorkspaceHistoryEntry } from './workspace-navigation-workspace-entry'
import {
  isScreenEntry,
  screenEntryKey,
  sortedPlaces,
  type WorkspaceScreenEntry
} from './workspace-screen-entry'

// Why: entries may be page sentinels, not just worktree IDs; names keep the "worktree" prefix for call-site stability.
export type WorktreeNavHistorySimpleViewEntry =
  | 'tasks'
  | 'automations'
  | 'artifacts'
  | 'skills'
  | 'plugins'
const SIMPLE_VIEW_ENTRIES: readonly WorktreeNavHistorySimpleViewEntry[] = [
  'tasks',
  'automations',
  'artifacts',
  'skills',
  'plugins'
]
export type WorktreeNavHistoryTaskDetailEntry =
  | {
      kind: 'task-detail'
      source: 'github'
      workItem: GitHubWorkItem
      sourceContext?: TaskSourceContext | null
      initialTab?: 'conversation' | 'checks' | 'files'
    }
  | {
      kind: 'task-detail'
      source: 'linear'
      issue: LinearIssue
      sourceContext?: TaskSourceContext | null
    }
  | {
      kind: 'task-detail'
      source: 'gitlab'
      workItem: GitLabWorkItem
      sourceContext?: TaskSourceContext | null
    }
  | {
      kind: 'task-detail'
      source: 'jira'
      issue: JiraIssue
      sourceContext?: TaskSourceContext | null
    }
/** One Automations sub-page, so titlebar Back steps through them like any other page. */
export type WorktreeNavHistoryAutomationsPageEntry = {
  kind: 'automations-page'
  location: AutomationsPageLocation
}
/** An open plugin page; names are kept because the plugin may be gone when the entry is replayed. */
export type WorktreeNavHistoryPluginPageEntry = {
  kind: 'plugin-page'
  tabKey: `plugin:${string}`
  title: string
  pluginName: string
  /** The workspace behind it, whose paired server may supply the page. */
  workspace?: { id: string; hostId: ExecutionHostId | null }
  /** What was open in it; absent until its visit is first recorded. */
  places?: ViewPlaces
}
/** A page and what is open in it. */
export type WorktreeNavHistoryPageEntry = {
  kind: 'page'
  view: Exclude<TopLevelView, 'terminal' | 'automations'>
  /** What was open in it. */
  places: ViewPlaces
}
export type WorktreeNavHistoryViewEntry =
  | { kind: 'start-page'; id: number }
  | WorktreeNavHistorySimpleViewEntry
  | WorktreeNavHistoryTaskDetailEntry
  | WorktreeNavHistoryAutomationsPageEntry
  | WorktreeNavHistoryPluginPageEntry
  | WorktreeNavHistoryPageEntry
export type WorktreeNavHistoryEntry =
  | (string & {})
  | WorktreeNavHistoryViewEntry
  | WorkspaceScreenEntry

function isSimpleViewEntry(
  entry: WorktreeNavHistoryEntry
): entry is WorktreeNavHistorySimpleViewEntry {
  return (
    typeof entry === 'string' &&
    SIMPLE_VIEW_ENTRIES.includes(entry as WorktreeNavHistorySimpleViewEntry)
  )
}

export function isViewEntry(entry: WorktreeNavHistoryEntry): entry is WorktreeNavHistoryViewEntry {
  return isSimpleViewEntry(entry) || (typeof entry === 'object' && !isScreenEntry(entry))
}

/** Whether an entry is `view`'s page, whatever is open in it. */
export function isEntryOfView(entry: WorktreeNavHistoryEntry | undefined, view: string): boolean {
  return (
    (typeof entry === 'string' && isSimpleViewEntry(entry) && entry === view) ||
    (typeof entry === 'object' && entry.kind === 'page' && entry.view === view)
  )
}

/** The workspace an entry shows; null for pages. */
export function historyEntryWorkspaceId(entry: WorktreeNavHistoryEntry | undefined): string | null {
  if (entry === undefined || isViewEntry(entry)) {
    return null
  }
  return readWorkspaceHistoryEntry(entry).worktreeId
}

export function getHistoryEntryKey(entry: WorktreeNavHistoryEntry): string {
  if (typeof entry === 'string') {
    return isSimpleViewEntry(entry) ? `view:${entry}` : `worktree:${entry}`
  }
  if (isScreenEntry(entry)) {
    return screenEntryKey(entry)
  }
  if (entry.kind === 'start-page') {
    return `view:start-page:${entry.id}`
  }
  if (entry.kind === 'plugin-page') {
    return `view:plugin-page:${JSON.stringify([entry.tabKey, sortedPlaces(entry.places ?? {})])}`
  }
  if (entry.kind === 'page') {
    return `view:page:${JSON.stringify([entry.view, sortedPlaces(entry.places)])}`
  }
  if (entry.kind === 'automations-page') {
    return `view:automations-page:${automationsPageLocationKey(entry.location)}`
  }
  if (entry.source === 'github') {
    const sourceScope =
      entry.sourceContext?.provider === 'github'
        ? getTaskSourceCacheScope(entry.sourceContext)
        : 'legacy'
    return `view:task-detail:github:${sourceScope}:${entry.workItem.repoId}:${entry.workItem.type}:${entry.workItem.number}:${entry.initialTab ?? 'conversation'}`
  }
  if (entry.source === 'gitlab') {
    const sourceScope =
      entry.sourceContext?.provider === 'gitlab'
        ? getTaskSourceCacheScope(entry.sourceContext)
        : 'legacy'
    return `view:task-detail:gitlab:${sourceScope}:${entry.workItem.repoId}:${entry.workItem.type}:${entry.workItem.number}`
  }
  if (entry.source === 'jira') {
    const sourceScope =
      entry.sourceContext?.provider === 'jira'
        ? getTaskSourceCacheScope(entry.sourceContext)
        : 'legacy'
    return `view:task-detail:jira:${sourceScope}:${entry.issue.siteId ?? 'selected'}:${entry.issue.key}`
  }
  const sourceScope =
    entry.sourceContext?.provider === 'linear'
      ? getTaskSourceCacheScope(entry.sourceContext)
      : 'legacy'
  return `view:task-detail:linear:${sourceScope}:${entry.issue.workspaceId ?? 'selected'}:${entry.issue.id}`
}
