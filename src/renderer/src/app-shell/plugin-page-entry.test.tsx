// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import type { PluginHostListEntry } from '../../../shared/plugins/plugin-list-entry'
import type { FloatingWorkspacePanelState } from '../components/floating-terminal/workspace/use-floating-workspace-panel'

// Only surfaces a page does not go through: the shell, rail, Plugins view and page are the real ones.
vi.mock('../components/sidebar/index', () => ({ default: () => null }))
vi.mock('../components/terminal/workbench/Terminal', () => ({ default: () => null }))
vi.mock('../components/plugins/list/PluginsSettingsSection', () => ({
  PluginsSettingsSection: () => <div data-testid="plugin-catalog" />
}))

import { openPluginPage } from '@/components/plugins/pages/plugin-pages'
import { AppWorkspaceShell } from './AppWorkspaceShell'
import { useAppChromeLayout } from './chrome/use-app-chrome-layout'

const PAGE = 'plugin:acme.fleet/board'

const fleet: PluginHostListEntry = {
  pluginKey: 'acme.fleet',
  consentFingerprint: 'test',
  name: 'Fleet',
  version: '1.0.0',
  publisher: 'acme',
  status: 'idle',
  needsReconsent: false,
  isDev: false,
  official: false,
  bundled: false,
  capabilities: [],
  panels: [{ id: 'board', title: 'Board', tabKey: PAGE, placement: 'page' }],
  commands: [],
  hasWorker: false,
  restarts: 0
}

let readPanelEntry: ReturnType<typeof vi.fn>

function Shell(): React.JSX.Element {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the shell reads only these fields.
  const floating = {
    open: false,
    showToggleButton: false,
    setOpenWithFocus: () => {}
  } as unknown as FloatingWorkspacePanelState
  return (
    <TooltipProvider>
      <AppWorkspaceShell layout={useAppChromeLayout()} floatingWorkspace={floating} />
    </TooltipProvider>
  )
}

const rail = (id: string): HTMLElement => {
  const button = document.querySelector<HTMLElement>(`[data-app-rail-item="${id}"]`)
  if (!button) {
    throw new Error(`the app rail has no ${id} button`)
  }
  return button
}
const currentRailItems = (): (string | null)[] =>
  [...document.querySelectorAll('[data-app-rail-item][aria-current="page"]')].map((item) =>
    item.getAttribute('data-app-rail-item')
  )
const shownPage = (): Element | null =>
  document.querySelector(`[data-plugin-page-host="${PAGE}"] iframe`)

beforeEach(() => {
  // happy-dom lays nothing out; with no height the rail folds every page into More.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1200, 800)
  )
  readPanelEntry = vi.fn(async () => ({ html: '<p>page</p>', sessionToken: 'session' }))
  window.api = {
    ...window.api,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a page reads only these.
    plugins: { list: async () => [fleet], onChanged: () => () => {}, readPanelEntry } as never
  }
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/home/test'),
      experimentalAppRail: true,
      pluginSystemEnabled: true,
      showPluginsButton: true
    },
    activeView: 'terminal',
    sidebarOpen: true
  })
  act(() => usePluginPanelsStore.getState().setPlugins([fleet]))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
  window.localStorage.clear()
})

it('opens a plugin page from the app rail and goes back to the workspace', async () => {
  render(<Shell />)
  fireEvent.click(rail(PAGE))
  await waitFor(() => expect(shownPage()).not.toBeNull(), { timeout: 20_000 })
  expect(readPanelEntry).toHaveBeenCalledWith(
    expect.objectContaining({ pluginKey: 'acme.fleet', panelId: 'board' })
  )
  expect(currentRailItems()).toEqual([PAGE])
  expect(document.querySelector('[data-testid="plugin-catalog"]')).toBeNull()

  // Plugins still opens the catalog, over the page that shares its view.
  fireEvent.click(rail('plugins'))
  await waitFor(() =>
    expect(document.querySelector('[data-testid="plugin-catalog"]')).not.toBeNull()
  )
  expect(shownPage()).toBeNull()
  expect(currentRailItems()).toEqual(['plugins'])

  fireEvent.click(rail(PAGE))
  await waitFor(() => expect(shownPage()).not.toBeNull())
  fireEvent.click(rail('workspaces'))
  expect(shownPage()).toBeNull()
  expect(useAppStore.getState().activeView).toBe('terminal')
  expect(useAppStore.getState().sidebarOpen).toBe(true)
}, 60_000)

it('returns to the workspace when the open page goes away with its plugin', async () => {
  render(<Shell />)
  fireEvent.click(rail(PAGE))
  await waitFor(() => expect(shownPage()).not.toBeNull(), { timeout: 20_000 })
  // Waiting for approval after an update: the page stays and comes back by itself.
  act(() => usePluginPanelsStore.getState().setPlugins([{ ...fleet, status: 'pending' }]))
  expect(useAppStore.getState().activeView).toBe('plugins')
  act(() => usePluginPanelsStore.getState().setPlugins([{ ...fleet, status: 'disabled' }]))
  expect(useAppStore.getState().activeView).toBe('terminal')
}, 60_000)

it('returns to the workspace when plugins are turned off while a page is open', async () => {
  render(<Shell />)
  fireEvent.click(rail(PAGE))
  await waitFor(() => expect(shownPage()).not.toBeNull(), { timeout: 20_000 })
  act(() =>
    useAppStore.setState(({ settings }) => ({
      settings: settings && { ...settings, pluginSystemEnabled: false }
    }))
  )
  expect(useAppStore.getState().activeView).toBe('terminal')
}, 60_000)

it('opens the page a window was made for once its plugin list has loaded', async () => {
  act(() => usePluginPanelsStore.setState(usePluginPanelsStore.getInitialState(), true))
  render(<Shell />)
  await act(async () => expect(await openPluginPage(PAGE)).toBe(true))
  await waitFor(() => expect(shownPage()).not.toBeNull(), { timeout: 20_000 })
}, 60_000)
