import { afterEach, beforeEach, expect, it, type Mock } from 'vitest'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import type { RpcDispatchStreamingOptions } from '../../../dispatch/dispatcher-stream-options'
import {
  clearStructuredHostStub,
  dispatcher,
  hostCalls,
  hostStub
} from '../protocol/structured-agent-session-rpc.test-fixture'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { envelope, request } from '../protocol/structured-agent-session-rpc-client.test-fixture'

const clientCapabilities = [STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY]
const window: RpcDispatchStreamingOptions = {
  caller: { kind: 'desktop' },
  clientKind: 'runtime',
  clientCapabilities
}
const programs: Record<string, RpcDispatchStreamingOptions> = {
  'the runtime socket': { caller: { kind: 'local-cli' } },
  'a plugin behind a window': {
    caller: { kind: 'desktop' },
    plugin: { key: 'local.example', name: 'Example', assertActive: () => {} }
  },
  'the orca CLI over a pairing': {
    callerScope: { kind: 'runtime-paired', grants: [] },
    caller: { kind: 'paired-device', deviceId: 'desktop-1', agent: true },
    clientKind: 'runtime',
    clientCapabilities
  }
}

beforeEach(() => setStructuredAgentSessionHost(hostStub()))
afterEach(clearStructuredHostStub)

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub host's mutations are vi.fn mocks.
const setOption = () =>
  (Reflect.get(hostCalls, 'mutations') as unknown as { setOption: Mock }).setOption

const pick = (value: string, transport: RpcDispatchStreamingOptions, current?: string) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub host's store is these vi.fn mocks.
  const { store } = Reflect.get(hostCalls, 'deps') as unknown as { store: { getRecord: Mock } }
  store.getRecord.mockReturnValue(current === undefined ? null : { permissionMode: current })
  return dispatcher().dispatch(
    request('agentSession.setOption', { envelope: envelope(), key: 'permissionMode', value }),
    transport
  )
}

it.each(Object.entries(programs))('%s can never give a chat more access', async (_, transport) => {
  for (const [from, to] of [
    ['ask', 'full-access'],
    ['ask', 'own'],
    ['ask', 'auto'],
    ['accept-edits', 'auto'],
    ['auto', 'full-access'],
    ['own', 'full-access'],
    [undefined, 'accept-edits']
  ] as const) {
    expect(await pick(to, transport, from)).toMatchObject({
      ok: false,
      error: { code: 'invalid_argument', message: expect.stringContaining('Only a person') }
    })
  }
  expect(setOption()).not.toHaveBeenCalled()
  // Narrowing, back to Ask or below the current mode, works from anywhere.
  expect(await pick('ask', transport, 'full-access')).toMatchObject({ ok: true })
  expect(await pick('auto', transport, 'full-access')).toMatchObject({ ok: true })
  expect(await pick('ask', transport)).toMatchObject({ ok: true })
})

it("a person's window may give a chat full access", async () => {
  expect(await pick('full-access', window, 'ask')).toMatchObject({ ok: true })
  expect(setOption()).toHaveBeenCalledTimes(1)
})
