import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PluginBadgeState } from '../../plugins/badge/plugin-badge-state'
import { PluginService } from '../../plugins/plugin-service'
import { installTestPlugin } from '../../plugins/plugin-service.test-fixture'
import type { PluginRuntimeDelegate } from '../../plugins/workers/host-api/plugin-host-service-bindings'
import type { PluginWorkerFactory } from '../../plugins/workers/worker-supervision/plugin-worker-startup'
import type { PluginHostCallOutcome } from '../../../shared/plugins/frames/plugin-protocol'

const electron = vi.hoisted(() => ({ dock: '', sent: vi.fn() }))

vi.mock('electron', () => ({
  app: { dock: { setBadge: (label: string) => (electron.dock = label) } }
}))

import {
  disposeUnreadDockBadge,
  setPluginDockBadgeCount,
  setUnreadDockBadgeCount
} from '../../dock/unread-badge'
import { bindPluginDockBadge } from '../../dock/plugin-dock-badge'
import { setAllWindowBroadcaster } from '../../host/full-window-broadcast-port'
import { registerPluginBadgeHandlers } from './plugin-badge-ipc'

type Worker = { setBadge: (count: unknown) => Promise<PluginHostCallOutcome>; crash: () => void }

const platform = process.platform
let userDataPath: string
let service: PluginService
let disabled: string[]
const workers = new Map<string, Worker>()
let whileStarting: (worker: Worker) => Promise<void>

const startWorker: PluginWorkerFactory = async ({ pluginId, executeHostCall }) => {
  const exits: ((code: number | null) => void)[] = []
  const worker: Worker = {
    setBadge: (count) => executeHostCall('badge.set', { count }),
    crash: () => exits.forEach((exit) => exit(1))
  }
  await whileStarting(worker)
  workers.set(pluginId, worker)
  return {
    commands: [],
    invokeCommand: async () => undefined,
    deliverEvent: () => undefined,
    requestFromPanel: async () => undefined,
    runHook: async () => undefined,
    notifyDataChanged: () => undefined,
    lastActivityAt: () => 0,
    inFlightCount: () => 0,
    whenIdle: async () => undefined,
    dispose: async () => undefined,
    kill: () => undefined,
    onExit: (exit) => void exits.push(exit)
  }
}

async function start(badge?: PluginBadgeState): Promise<[Worker, Worker]> {
  const install = (id: string) =>
    installTestPlugin(userDataPath, { id, main: 'worker.js' }, { 'worker.js': '' })
  const plugins = [await install('one'), await install('two')]
  service = new PluginService({
    userDataPath,
    hostVersion: '1.4.0',
    isPluginSystemEnabled: () => true,
    getDisabledPlugins: () => disabled,
    getPluginConsents: () =>
      Object.fromEntries(plugins.map((plugin) => [plugin.pluginKey, plugin.consentFingerprint])),
    getDevPluginPaths: () => [],
    workerFactory: startWorker,
    ...(badge ? { badge } : {})
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: badge.set uses no runtime service.
  service.setRuntimeDelegate({} as PluginRuntimeDelegate)
  setAllWindowBroadcaster(electron.sent)
  registerPluginBadgeHandlers(service, { handle: () => undefined })
  bindPluginDockBadge(service)
  await service.initialize()
  for (const { pluginKey } of plugins) {
    await service.eventDelivery.ensureWorker(service.findValidPlugin(pluginKey)!)
  }
  return [workers.get('samples.one')!, workers.get('samples.two')!]
}

beforeEach(async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  userDataPath = await mkdtemp(join(tmpdir(), 'orca-plugin-badge-'))
  disabled = []
  whileStarting = async () => undefined
  setPluginDockBadgeCount(0)
  setUnreadDockBadgeCount(0)
})

afterEach(async () => {
  setAllWindowBroadcaster(null)
  await service.dispose()
  await rm(userDataPath, { recursive: true, force: true })
  Object.defineProperty(process, 'platform', { value: platform })
})

it("adds the plugins' counts to Orca's own, and neither overwrites the other", async () => {
  const badge = new PluginBadgeState()
  const [one, two] = await start(badge)
  setUnreadDockBadgeCount(4)
  expect(await one.setBadge(3)).toEqual({ ok: true, value: { ok: true } })
  expect(electron.dock).toBe('7')
  await two.setBadge(2)
  expect(electron.dock).toBe('9')
  expect(electron.sent).toHaveBeenLastCalledWith('plugins:badgesChanged', {
    'samples.one': 3,
    'samples.two': 2
  })
  setUnreadDockBadgeCount(0)
  expect(electron.dock).toBe('5')
  await one.setBadge(98)
  expect(electron.dock).toBe('99+')
  await one.setBadge(0)
  expect(badge.snapshot()).toEqual({ 'samples.two': 2 })
  expect(await two.setBadge(-1)).toMatchObject({ ok: false, code: 'invalid_params' })
  expect(await two.setBadge(1.5)).toMatchObject({ ok: false, code: 'invalid_params' })
  expect(electron.dock).toBe('2')
})

it('drops only the count of a plugin that crashed, was disabled or was removed', async () => {
  const badge = new PluginBadgeState()
  const [one, two] = await start(badge)
  await one.setBadge(3)
  await two.setBadge(2)
  one.crash()
  expect(badge.snapshot()).toEqual({ 'samples.two': 2 })
  expect(electron.dock).toBe('2')

  await vi.waitFor(() => expect(workers.get('samples.one')).not.toBe(one), { timeout: 5000 })
  await workers.get('samples.one')!.setBadge(5)
  disabled = ['samples.two']
  await service.refresh()
  expect(badge.snapshot()).toEqual({ 'samples.one': 5 })
  expect(await two.setBadge(9)).toMatchObject({ ok: false })

  await service.removePlugin('samples.one', async () => undefined)
  expect(badge.snapshot()).toEqual({})
  expect(electron.dock).toBe('')
})

it('keeps the count a restarting worker sets before it is ready', async () => {
  const badge = new PluginBadgeState()
  const [one] = await start(badge)
  await one.setBadge(3)
  whileStarting = async (worker) => {
    await worker.setBadge(6)
    // Another plugin's change, while this one still restarts.
    service.notifyAppearanceChanged()
  }
  one.crash()
  expect(badge.snapshot()).toEqual({})
  await vi.waitFor(() => expect(workers.get('samples.one')).not.toBe(one), { timeout: 5000 })
  expect(badge.snapshot()).toEqual({ 'samples.one': 6 })
})

it('refuses a count where Orca has no window', async () => {
  const [one] = await start()
  expect(await one.setBadge(3)).toMatchObject({ ok: false, code: 'unavailable' })
  expect(electron.dock).toBe('')
})

it('clears the Dock when Orca quits and takes no count after that', async () => {
  const [one] = await start(new PluginBadgeState())
  await one.setBadge(3)
  disposeUnreadDockBadge()
  expect(electron.dock).toBe('')
  await one.setBadge(4)
  expect(electron.dock).toBe('')
})
