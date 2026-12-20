import { z } from 'zod'
import { isPluginPanelTabKey } from '#shared/plugins/frames/plugin-tab-key'
import { isPlainRecord } from '#shared/validation/plain-record'
import {
  MAX_WORKSPACE_HISTORY,
  type WorktreeNavHistoryEntry
} from '@/store/slices/ui/workspace-navigation-history'
import { normalizeRightSidebarRoute } from '@/store/slices/right-sidebar/right-sidebar-route'
import { normalizeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { TabContentType } from '../../../../../shared/workspace-layout/tab-groups/tab-types'

const STORAGE_KEY = 'orca.screenHistory'

export type ScreenHistory = {
  worktreeNavHistory: WorktreeNavHistoryEntry[]
  worktreeNavHistoryIndex: number
}

const tabRef = z.object({
  id: z.string(),
  contentType: z.custom<TabContentType>((value) => typeof value === 'string'),
  entityId: z.string()
})

const savedHostId = z
  .string()
  .nullable()
  .transform((id) => normalizeExecutionHostId(id))

// Absent in histories saved before steps inside a view were recorded.
const savedPlaces = z.record(z.string(), z.string().nullable()).default({})

const savedEntry = z.union([
  z.string().min(1),
  z.object({
    kind: z.literal('page'),
    view: z.enum([
      'settings',
      'activity',
      'space',
      'plugins',
      'mobile',
      'tasks',
      'skills',
      'artifacts'
    ]),
    places: savedPlaces
  }),
  z.object({
    kind: z.literal('plugin-page'),
    tabKey: z.custom<`plugin:${string}`>(
      (value) => typeof value === 'string' && isPluginPanelTabKey(value)
    ),
    title: z.string(),
    pluginName: z.string(),
    workspace: z.object({ id: z.string().min(1), hostId: savedHostId }).optional(),
    places: savedPlaces
  }),
  z.object({
    kind: z.literal('workspace-screen'),
    worktreeId: z.string().min(1),
    hostId: savedHostId,
    tab: tabRef.nullable(),
    otherTabs: z.array(tabRef),
    sidebarOpen: z.boolean(),
    sidebarBody: z.enum(['workspaces', 'agents']),
    rightSidebarOpen: z.boolean(),
    rightSidebarTab: z.string().transform((tab) => normalizeRightSidebarRoute(tab).rightSidebarTab),
    botPanel: z.string().nullable(),
    botItem: z.string().nullable(),
    places: savedPlaces
  })
])

/** Until v1.4.329 the Plugins view was saved as a `page` that named the plugin page it showed. */
function fromOlderOrca(candidate: unknown): unknown {
  if (!isPlainRecord(candidate) || candidate.kind !== 'page' || candidate.view !== 'plugins') {
    return candidate
  }
  const { pluginPage, workspace, places } = candidate
  return typeof pluginPage === 'string'
    ? { kind: 'plugin-page', tabKey: pluginPage, title: '', pluginName: '', workspace, places }
    : candidate
}

const savedHistory = z.object({ entries: z.array(z.unknown()), index: z.number().int() })

/** Task details hold the whole issue, so only their page is saved. */
function toSavedEntry(entry: WorktreeNavHistoryEntry): WorktreeNavHistoryEntry {
  if (typeof entry === 'string') {
    return entry
  }
  return entry.kind === 'task-detail'
    ? 'tasks'
    : entry.kind === 'automations-page'
      ? 'automations'
      : entry
}

export function serializeScreenHistory(history: ScreenHistory): string {
  return JSON.stringify({
    entries: history.worktreeNavHistory.map(toSavedEntry),
    index: history.worktreeNavHistoryIndex
  })
}

/** Unreadable entries are dropped one by one; the cursor stays on its entry or the one before it. */
export function parseScreenHistory(raw: string | null): ScreenHistory | null {
  let value: unknown
  try {
    value = JSON.parse(raw ?? 'null')
  } catch {
    return null
  }
  const saved = savedHistory.safeParse(value)
  if (!saved.success) {
    return null
  }
  const entries: WorktreeNavHistoryEntry[] = []
  let index = -1
  for (const [position, candidate] of saved.data.entries
    .slice(0, MAX_WORKSPACE_HISTORY)
    .entries()) {
    const entry = savedEntry.safeParse(fromOlderOrca(candidate))
    if (entry.success) {
      entries.push(entry.data)
      if (position <= saved.data.index) {
        index = entries.length - 1
      }
    }
  }
  return entries.length > 0
    ? { worktreeNavHistory: entries, worktreeNavHistoryIndex: Math.max(0, index) }
    : null
}

export function readSavedScreenHistory(): ScreenHistory | null {
  try {
    return parseScreenHistory(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return null
  }
}

export function saveScreenHistory(serialized: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized)
  } catch {
    // Storage can be blocked or full; only history after a restart is lost.
  }
}
