import { expect, it } from 'vitest'
import type { WorktreeNavHistoryEntry } from '@/store/slices/ui/workspace-navigation-history'
import { parseScreenHistory, serializeScreenHistory } from './saved-screen-history'

const chat: WorktreeNavHistoryEntry = {
  kind: 'workspace-screen',
  worktreeId: 'folder:bot',
  hostId: 'runtime:spark',
  tab: { id: 't1', contentType: 'agent-session', entityId: 's1' },
  otherTabs: [],
  sidebarOpen: true,
  sidebarBody: 'workspaces',
  rightSidebarOpen: true,
  rightSidebarTab: 'bot-activity',
  botPanel: 'runtime:spark/bot',
  botItem: 'item-84'
}

const FLEET: WorktreeNavHistoryEntry = {
  kind: 'plugin-page',
  tabKey: 'plugin:acme.fleet/home',
  title: 'Fleet',
  pluginName: 'Fleet'
}

it('reads the plugin pages an older Orca saved', () => {
  const saved = (pluginPage: string | null) => ({ kind: 'page', view: 'plugins', pluginPage })
  const raw = JSON.stringify({ entries: [saved('plugin:acme.fleet/home'), saved(null)], index: 0 })
  expect(parseScreenHistory(raw)).toEqual({
    worktreeNavHistory: [
      { kind: 'plugin-page', tabKey: 'plugin:acme.fleet/home', title: '', pluginName: '' },
      'plugins'
    ],
    worktreeNavHistoryIndex: 0
  })
})

it('brings screens back after a restart', () => {
  const history = {
    worktreeNavHistory: ['repo::/a', chat, { kind: 'page', view: 'settings' }, FLEET, 'plugins'],
    worktreeNavHistoryIndex: 1
  } satisfies Parameters<typeof serializeScreenHistory>[0]
  expect(parseScreenHistory(serializeScreenHistory(history))).toEqual(history)
})

it('saves the page of an open issue, never its text', () => {
  const issue: WorktreeNavHistoryEntry = {
    kind: 'task-detail',
    source: 'github',
    workItem: {
      id: 'issue:1',
      type: 'issue',
      number: 1,
      title: 'secret title',
      state: 'open',
      url: 'https://github.com/o/r/issues/1',
      labels: [],
      updatedAt: '2026-12-20T00:00:00Z',
      author: null,
      repoId: 'r'
    }
  }
  const text = serializeScreenHistory({
    worktreeNavHistory: [issue],
    worktreeNavHistoryIndex: 0
  })
  expect(text).not.toContain('secret title')
  expect(parseScreenHistory(text)?.worktreeNavHistory).toEqual(['tasks'])
})

it('drops damaged entries and keeps the cursor on the entry it named', () => {
  const raw = JSON.stringify({ entries: [{ kind: 'gone' }, 'repo::/a', chat], index: 2 })
  expect(parseScreenHistory(raw)).toEqual({
    worktreeNavHistory: ['repo::/a', chat],
    worktreeNavHistoryIndex: 1
  })
  expect(parseScreenHistory('{"entries":')).toBeNull()
  expect(parseScreenHistory(null)).toBeNull()
})
