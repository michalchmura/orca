import { noClientBrowserPages } from '../../testing/no-client-browser-pages.test-fixtures'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PluginService } from '../../../../plugins/plugin-service'
import {
  installTestPlugin,
  type InstalledTestPlugin
} from '../../../../plugins/plugin-service.test-fixture'
import type { PluginPairedFrameEvent } from '../../../../../shared/plugins/frames/plugin-paired-frame'
import { RpcDispatcher } from '../../dispatcher'
import type { RpcCallerScope } from '../../callers/rpc-caller-scope'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { setPluginServiceForRpc } from './plugin-rpc-slots'
import { PLUGIN_PAIRED_FRAME_METHODS } from './plugin-paired-frame-methods'

const OPTED_IN = '<meta name="orca-paired-server" content="1"><p>server page</p>'

describe('plugins.pairedFrame', () => {
  let userDataPath: string
  let service: PluginService
  let installed: InstalledTestPlugin
  let shown: string[]

  const start = async (html: string, capabilities: { kind: string }[]): Promise<void> => {
    installed = await installTestPlugin(
      userDataPath,
      {
        id: 'board',
        capabilities,
        contributes: { panels: [{ id: 'main', title: 'Board', entry: 'panel.html' }] }
      },
      { 'panel.html': html }
    )
    service = new PluginService({
      userDataPath,
      hostVersion: '1.4.315',
      isPluginSystemEnabled: () => true,
      getDevPluginPaths: () => [],
      getPluginConsents: () => ({ [installed.pluginKey]: installed.consentFingerprint }),
      getDisabledPlugins: () => []
    })
    await service.initialize()
    setPluginServiceForRpc(service)
  }

  const dispatcher = (): RpcDispatcher =>
    new RpcDispatcher({
      runtime: {
        parts: {
          events: { subscriptions: { registerOwned: () => ({ releaseIfCurrent: () => {} }) } },
          host: { getRuntimeId: () => 'runtime' },
          browser: noClientBrowserPages,
          catalog: {
            showManagedWorktree: async (selector: string) => {
              shown.push(selector)
              return { id: 'repo::/srv/shop' }
            }
          }
        }
      } as unknown as OrcaRuntimeService,
      methods: PLUGIN_PAIRED_FRAME_METHODS
    })

  const open = async (device: string) => {
    const events: PluginPairedFrameEvent[] = []
    const context = { clientId: device, pairedDeviceId: device, connectionId: `c-${device}` }
    await dispatcher().dispatchStreaming(
      {
        id: 'open',
        authToken: 't',
        method: 'plugins.pairedFrame.open',
        params: { pluginKey: installed.pluginKey, surface: 'panel', contributionId: 'main' }
      },
      (raw) => {
        const response = JSON.parse(raw) as { ok: boolean; result: PluginPairedFrameEvent }
        if (response.ok) {
          events.push(response.result)
        }
      },
      context
    )
    const ready = events.find((event) => event.type === 'ready')
    const call = async (as: string, action: string, params: unknown) => {
      const response = await dispatcher().dispatch(
        {
          id: 'call',
          authToken: 't',
          method: 'plugins.pairedFrame.call',
          params: { viewerId: ready?.viewerId, action, params }
        },
        { clientId: as, pairedDeviceId: as, connectionId: 'another-socket' }
      )
      return response.ok ? (response.result as { outcome: unknown }).outcome : response.error
    }
    return { events, ready, call }
  }

  beforeEach(async () => {
    userDataPath = await mkdtemp(join(tmpdir(), 'orca-paired-frame-'))
    shown = []
  })
  afterEach(async () => {
    setPluginServiceForRpc(null)
    await service.dispose()
    await rm(userDataPath, { recursive: true, force: true })
  })

  it('hands out a page only when it opts in, and never its session token', async () => {
    await start('<p>server page</p>', [])
    expect((await open('mac')).events).toEqual([
      { type: 'refused', reason: 'outdated' },
      { type: 'end' }
    ])
    await service.dispose()
    await rm(join(userDataPath, 'plugins'), { recursive: true, force: true })
    await start(OPTED_IN, [])
    const { events, ready } = await open('mac')
    expect(ready).toMatchObject({ type: 'ready', html: OPTED_IN, version: '1.0.0' })
    expect(JSON.stringify(events)).not.toContain('sessionToken')
  })

  it('answers only the device that opened the frame', async () => {
    await start(OPTED_IN, [{ kind: 'storage:own' }])
    const { call } = await open('mac')
    expect(await call('mac', 'nope.method', {})).toMatchObject({
      ok: false,
      code: 'unknown_method'
    })
    expect(await call('other-mac', 'nope.method', {})).toEqual({
      ok: false,
      code: 'unavailable',
      error: 'this panel session ended'
    })
  })

  it("opens files in the desktop only with this host's grant, and never outside a workspace", async () => {
    const file = { workspaceId: 'repo::/srv/shop', path: '.agents/web.json' }
    await start(OPTED_IN, [])
    const denied = await open('mac')
    expect(await denied.call('mac', 'editor.open', file)).toMatchObject({
      code: 'capability_denied'
    })
    expect(await denied.call('mac', 'terminal.focus', { terminalId: 't' })).toMatchObject({
      code: 'capability_denied'
    })
    await service.dispose()
    await rm(join(userDataPath, 'plugins'), { recursive: true, force: true })
    await start(OPTED_IN, [{ kind: 'workspace:write' }])
    const granted = await open('mac')
    for (const path of ['../../etc/passwd', '/etc/passwd', 'a/../../b']) {
      expect(await granted.call('mac', 'editor.open', { ...file, path })).toMatchObject({
        code: 'invalid_params'
      })
    }
    expect(shown).toEqual([])
    expect(await granted.call('mac', 'editor.open', file)).toEqual({
      ok: true,
      value: { opened: true }
    })
    expect(granted.events.at(-1)).toEqual({
      type: 'open-file',
      worktreeId: 'repo::/srv/shop',
      relativePath: '.agents/web.json'
    })
  })

  it("refuses a shared bot's teammates all three methods, and serves the owner's paired desktop", async () => {
    await start(OPTED_IN, [{ kind: 'workspace:write' }])
    const { ready } = await open('mac')
    const { pluginKey } = installed
    const file = { workspaceId: 'repo::/srv/shop', path: 'a.json' }
    const viewerId = ready?.viewerId
    const calls: [string, unknown][] = [
      [
        'plugins.pairedFrame.open',
        { pluginKey, surface: 'panel', contributionId: 'main', workspaceId: 'repo::/srv/shop' }
      ],
      ['plugins.pairedFrame.call', { viewerId, action: 'editor.open', params: file }],
      ['plugins.pairedFrame.focus', { viewerId, workspaceId: 'repo::/srv/shop' }]
    ]
    // The same device and viewer id throughout, so only the caller's scope can decide.
    const answers = async (callerScope: RpcCallerScope) => {
      const answered: {
        ok: boolean
        result?: unknown
        error?: { code: string; message: string }
      }[] = []
      for (const [method, params] of calls) {
        await dispatcher().dispatchStreaming(
          { id: method, authToken: 't', method, params },
          (raw) => answered.push(JSON.parse(raw)),
          { clientId: 'mac', pairedDeviceId: 'mac', connectionId: 'c', callerScope }
        )
      }
      return answered
    }
    const teammate = { kind: 'bot-share', botId: 'bot', accountId: 'alice' } as const
    for (const scope of [teammate, { ...teammate, workspaceTier: true } as const]) {
      const refused = await answers(scope)
      // The class table's own refusal: a later gate would also stop some of these.
      expect(refused.map((answer) => answer.error)).toEqual(
        calls.map(([method]) => ({
          code: 'forbidden',
          message: `Method '${method}' is not available to a shared agent's teammates`
        }))
      )
      expect(shown).toEqual([])
    }
    const served = await answers({ kind: 'runtime-paired', grants: [] })
    expect(served.filter((answer) => !answer.ok)).toEqual([])
    expect(served.map((answer) => answer.result)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'ready' }),
        { outcome: { ok: true, value: { opened: true } } },
        { focused: true }
      ])
    )
    expect(shown).toEqual(['id:repo::/srv/shop'])
  })
})
