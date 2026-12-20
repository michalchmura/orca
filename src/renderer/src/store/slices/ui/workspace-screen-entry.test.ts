import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { makeWorktree } from '../worktrees/worktree.test-fixture'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { AppState } from '../../types'
import { selectOpenPluginPage } from '../../open-plugin-page'
import { makeStructuredChatTab } from '../tabs/tab-group.test-fixture'
import { createSettingsSearchState } from '../settings/settings-search-state'
import { createUISlice } from './create-ui-slice'
import {
  createWorktreeNavHistorySlice,
  setWorktreeNavActivator,
  setWorktreeNavScreenHooks,
  setWorktreeNavViewActivator,
  type WorktreeNavHistoryPageEntry,
  type WorktreeNavHistoryPluginPageEntry
} from './workspace-navigation-history'
import type { WorkspaceScreenEntry } from './workspace-screen-entry'

const restored = vi.fn<(entry: WorkspaceScreenEntry) => void>()
let store: StoreApi<AppState>

/** Only the slices the history reads; opening a page records its visit. */
function createUIStore(): StoreApi<AppState> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return createStore<any>()((...args: any[]) => ({
    repos: [],
    worktreesByRepo: {},
    ...createSettingsSearchState(args[0]),
    ...createWorktreeNavHistorySlice(...(args as Parameters<typeof createWorktreeNavHistorySlice>)),
    ...createUISlice(...(args as Parameters<typeof createUISlice>))
  })) as unknown as StoreApi<AppState>
}

function screen(
  worktreeId: string,
  tabId: string | null,
  layout: Partial<WorkspaceScreenEntry> = {}
): WorkspaceScreenEntry {
  return {
    kind: 'workspace-screen',
    worktreeId,
    hostId: null,
    tab: tabId ? { id: tabId, contentType: 'agent-session', entityId: `chat-${tabId}` } : null,
    otherTabs: [],
    sidebarOpen: true,
    sidebarBody: 'workspaces',
    rightSidebarOpen: true,
    rightSidebarTab: 'bot-activity',
    botPanel: 'bot',
    botItem: null,
    places: {},
    ...layout
  }
}

const chatTab = (worktreeId: string, id: string, entityId = `chat-${id}`): Tab =>
  makeStructuredChatTab({ id, worktreeId, entityId })

function openTabs(tabs: Record<string, string[]>): void {
  store.setState({
    unifiedTabsByWorktree: Object.fromEntries(
      Object.entries(tabs).map(([worktreeId, ids]) => [
        worktreeId,
        ids.map((id) => chatTab(worktreeId, id))
      ])
    )
  })
}

const workspaces = (...ids: string[]): AppState['worktreesByRepo'] => ({
  r: ids.map((id) => makeWorktree({ id, repoId: 'r', displayName: id }))
})

const show = (entry: WorkspaceScreenEntry, landed = false): void =>
  store.getState().recordScreenVisit(entry, landed)

const page = (
  view: WorktreeNavHistoryPageEntry['view'],
  places: WorktreeNavHistoryPageEntry['places'] = {}
): WorktreeNavHistoryPageEntry => ({ kind: 'page', view, places })

const visit = (
  entry: WorktreeNavHistoryPageEntry | WorktreeNavHistoryPluginPageEntry,
  landed = false
): void => store.getState().recordScreenVisit(entry, landed)

const steps = (): (string | null)[] =>
  store
    .getState()
    .worktreeNavHistory.map((entry) =>
      typeof entry === 'string'
        ? entry
        : entry.kind === 'workspace-screen'
          ? `${entry.worktreeId}/${entry.tab?.id ?? '-'}`
          : entry.kind
    )

beforeEach(() => {
  store = createUIStore()
  store.setState({
    folderWorkspaces: [],
    worktreesByRepo: workspaces('A', 'B')
  })
  openTabs({ A: ['1', '2', '3'], B: ['9'] })
  setWorktreeNavActivator(() => true)
  setWorktreeNavViewActivator(() => {})
  setWorktreeNavScreenHooks({ capture: () => {}, land: () => {}, restore: restored })
})

afterEach(() => {
  restored.mockReset()
  setWorktreeNavActivator(null)
  setWorktreeNavViewActivator(null)
  setWorktreeNavScreenHooks(null)
})

describe('workspace screens in Back/Forward history', () => {
  it('goes back to the tab, panel and item as they were left, then forward again', () => {
    store.getState().recordWorktreeVisit('A')
    show(screen('A', '1', { botItem: 'item-84' }))
    show(screen('A', '2'))
    store.getState().recordWorktreeVisit('B')
    show(screen('B', '9', { rightSidebarOpen: false }))
    expect(steps()).toEqual(['A/1', 'A/2', 'B/9'])

    store.getState().goBackWorktree()
    store.getState().goBackWorktree()
    expect(restored.mock.lastCall?.[0]).toEqual(screen('A', '1', { botItem: 'item-84' }))
    store.getState().goForwardWorktree()
    store.getState().goForwardWorktree()
    expect(restored.mock.lastCall?.[0]).toEqual(screen('B', '9', { rightSidebarOpen: false }))
  })

  it('drops Forward when a new screen follows Back, but not when the layout changes', () => {
    show(screen('A', '1'))
    show(screen('A', '2'))
    store.getState().goBackWorktree()
    show(screen('A', '1', { sidebarOpen: false }))
    expect(steps()).toEqual(['A/1', 'A/2'])
    show(screen('A', '3'))
    expect(steps()).toEqual(['A/1', 'A/3'])
  })

  it('skips closed tabs and deleted workspaces, and never stops on the screen already shown', () => {
    show(screen('A', '1'))
    show(screen('A', '2'))
    show(screen('B', '9'))
    show(screen('A', '1'))
    openTabs({ A: ['1', '3'], B: ['9'] })
    store.setState({ worktreesByRepo: workspaces('A') })
    store.getState().goBackWorktree()
    expect(restored).not.toHaveBeenCalled()
    expect(store.getState().worktreeNavHistoryIndex).toBe(3)
  })

  it('keeps a screen whose tabs a paired server has not sent yet', () => {
    show(screen('B', '9'))
    show(screen('A', '1'))
    openTabs({ A: ['1'] })
    store.getState().goBackWorktree()
    expect(restored.mock.lastCall?.[0]).toEqual(screen('B', '9'))
  })

  it('finds a chat whose tab got a new id', () => {
    show(screen('A', '1'))
    show(screen('B', '9'))
    store.setState({ unifiedTabsByWorktree: { A: [chatTab('A', 'new', 'chat-1')] } })
    store.getState().goBackWorktree()
    expect(restored).toHaveBeenCalledOnce()
  })

  it('treats the neighbour shown after closing a tab as the same step', () => {
    show(screen('A', '1'))
    show(screen('A', '2'))
    openTabs({ A: ['1', '3'], B: ['9'] })
    show(screen('A', '3'))
    expect(steps()).toEqual(['A/1', 'A/3'])
  })

  it('ignores focus moving between visible splits', () => {
    const second = { id: '2', contentType: 'agent-session', entityId: 'chat-2' } as const
    const first = { id: '1', contentType: 'agent-session', entityId: 'chat-1' } as const
    show(screen('A', '1', { otherTabs: [second] }))
    show(screen('A', '2', { otherTabs: [first] }))
    expect(steps()).toEqual(['A/2'])
  })

  it('keeps Forward when Back lands on a split that was closed meanwhile', () => {
    const second = { id: '2', contentType: 'agent-session', entityId: 'chat-2' } as const
    show(screen('A', '1', { otherTabs: [second] }))
    show(screen('A', '3'))
    store.getState().goBackWorktree()
    show(screen('A', '1'), true)
    expect(steps()).toEqual(['A/1', 'A/3'])
    store.getState().goForwardWorktree()
    expect(restored.mock.lastCall?.[0]).toEqual(screen('A', '3'))
  })

  it('steps back when a page over the workspace closes, keeping it ahead', () => {
    show(screen('A', '1'))
    store.getState().recordViewVisit(page('mobile'))
    show(screen('A', '1'))
    expect(steps()).toEqual(['A/1', 'page'])
    expect(store.getState().worktreeNavHistoryIndex).toBe(0)
  })

  it('keeps the open item while the bot list is still loading after a restart', () => {
    show(screen('A', '1', { botItem: 'item-84' }))
    show(screen('A', '1', { botPanel: null, sidebarOpen: false }))
    expect(store.getState().worktreeNavHistory).toEqual([
      screen('A', '1', { botItem: 'item-84', sidebarOpen: false })
    ])
  })

  it('replaces the empty screen a workspace shows before its first tab', () => {
    show(screen('A', null))
    show(screen('A', '1'))
    expect(steps()).toEqual(['A/1'])
  })

  it('brings the saved history back only into a session that has none of its own', () => {
    const saved = { worktreeNavHistory: [screen('A', '1'), 'B'], worktreeNavHistoryIndex: 1 }
    store.getState().hydrateNavHistory(saved)
    expect(steps()).toEqual(['A/1', 'B'])
    store.getState().hydrateNavHistory({ worktreeNavHistory: ['A'], worktreeNavHistoryIndex: 0 })
    expect(steps()).toEqual(['A/1', 'B'])
  })

  it('keeps a plugin page the window was opened for when the saved history comes back', () => {
    store.getState().recordViewVisit(fleet)
    store
      .getState()
      .hydrateNavHistory({ worktreeNavHistory: ['A', 'B'], worktreeNavHistoryIndex: 1 })
    expect(store.getState()).toMatchObject({
      worktreeNavHistory: ['A', 'B', fleet],
      worktreeNavHistoryIndex: 2
    })
  })

  it('finds the plugin page ahead when Back went to an older Settings step', () => {
    show(screen('A', '1'))
    visit(page('settings'))
    visit({ ...fleet, places: {} })
    visit(page('settings'))
    store.setState({
      activeView: 'settings',
      previousViewBeforeSettings: 'plugins',
      worktreeNavHistoryIndex: 1
    })
    store.getState().closeSettingsPage()
    expect(selectOpenPluginPage(store.getState())?.tabKey).toBe(fleet.tabKey)
  })

  it('adds a step for another item, panel tab or place, not for opening the panel', () => {
    const place = (value: string | null) => ({ places: { 'terminal:bot-settings': value } })
    show(screen('A', '1', { rightSidebarOpen: false }))
    show(screen('A', '1'))
    expect(steps()).toHaveLength(1)
    show(screen('A', '1', { botItem: 'item-84' }))
    show(screen('A', '1', { botItem: 'item-85' }))
    show(screen('A', '1', { botItem: 'item-85', rightSidebarTab: 'bot-chats' }))
    expect(steps()).toHaveLength(4)
    show(screen('A', '1', { botItem: 'item-85', rightSidebarTab: 'bot-chats', ...place(null) }))
    expect(steps()).toHaveLength(4)
    show(screen('A', '1', { botItem: 'item-85', rightSidebarTab: 'bot-chats', ...place('soul') }))
    expect(steps()).toHaveLength(5)
  })

  it('steps through what was opened in a page, then leaves it', () => {
    const open = (section: string) => page('settings', { 'settings:section': section })
    show(screen('A', '1'))
    visit(page('settings'))
    visit(open('general'))
    visit(open('bots'))
    expect(store.getState().worktreeNavHistory).toEqual([
      screen('A', '1'),
      open('general'),
      open('bots')
    ])
    store.getState().goBackWorktree()
    visit(open('general'), true)
    store.getState().goBackWorktree()
    expect(restored.mock.lastCall?.[0]).toEqual(screen('A', '1'))
    store.getState().goForwardWorktree()
    store.getState().goForwardWorktree()
    expect(store.getState().worktreeNavHistoryIndex).toBe(2)
  })

  it('turns the plain entry of Tasks into the page with its open source, and still rewinds past it', () => {
    show(screen('A', '1'))
    store.getState().recordViewVisit('skills')
    visit(page('skills', { 'skills:tab': 'skills' }))
    visit(page('skills', { 'skills:tab': 'shared' }))
    store.getState().recordViewVisit('skills')
    expect(store.getState().worktreeNavHistory).toHaveLength(3)
    store.getState().closeSkillsPage()
    expect(store.getState().worktreeNavHistoryIndex).toBe(0)
  })

  const fleet: WorktreeNavHistoryPluginPageEntry = {
    kind: 'plugin-page',
    tabKey: 'plugin:a.b/home',
    title: 'Fleet',
    pluginName: 'Fleet'
  }

  it('keeps the workspace behind a plugin page while a restart has not loaded it', () => {
    const workspace = { id: 'A', hostId: null }
    visit({ ...fleet, workspace, places: {} })
    visit({ ...fleet, places: {} })
    expect(store.getState().worktreeNavHistory).toEqual([{ ...fleet, workspace, places: {} }])
  })

  it('steps through a plugin page, which stays the open one, and back to the workspace', () => {
    const open = (place: string) => ({ ...fleet, places: { 'plugins:page': place } })
    show(screen('A', '1'))
    store.getState().recordViewVisit(fleet)
    visit(open('board'))
    visit(open('task'))
    // Its icon again: the page is open already.
    store.getState().recordViewVisit(fleet)
    expect(store.getState().worktreeNavHistory).toEqual([
      screen('A', '1'),
      open('board'),
      open('task')
    ])
    store.setState({ activeView: 'plugins' })
    expect(selectOpenPluginPage(store.getState())?.tabKey).toBe(fleet.tabKey)
    store.getState().recordViewVisit('plugins')
    expect(selectOpenPluginPage(store.getState())).toBeNull()
    store.getState().closePluginsPage()
    expect(store.getState().worktreeNavHistoryIndex).toBe(0)
  })

  it.each([
    ['settings', 'previousViewBeforeSettings', 'closeSettingsPage'],
    ['mobile', 'previousViewBeforeMobile', 'closeMobilePage'],
    ['activity', 'previousViewBeforeActivity', 'closeActivityPage'],
    ['space', 'previousViewBeforeSpace', 'closeSpacePage']
  ] as const)('shows the plugin page again after %s closes over it', (view, before, close) => {
    show(screen('A', '1'))
    visit({ ...fleet, places: {} })
    visit(page(view))
    store.setState({ activeView: view, [before]: 'plugins' })
    store.getState()[close]()
    expect(selectOpenPluginPage(store.getState())?.tabKey).toBe(fleet.tabKey)
    // Over anything else, closing leaves the step to the recorder.
    store.setState({ activeView: view, [before]: 'tasks', worktreeNavHistoryIndex: 2 })
    store.getState()[close]()
    expect(store.getState()).toMatchObject({ activeView: 'tasks', worktreeNavHistoryIndex: 2 })
  })

  it('stays limited to 50 steps', () => {
    for (let visit = 0; visit < 60; visit++) {
      show(screen('A', visit % 2 ? '1' : '2'))
    }
    expect(steps()).toHaveLength(50)
  })
})
