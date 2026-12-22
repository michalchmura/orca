import { afterEach, expect, it } from 'vitest'
import { installClaudeAccountPins } from '../../../claude-accounts/profiles/routing/claude-account-pins'
import { hostTestRestingOptionsRecord } from '../host/testing/structured-agent-session-host-test-data.test-fixture'
import { SelectedAccountChats } from './structured-agent-session-usage-limit-selected'

afterEach(() => installClaudeAccountPins(undefined))

it("a switch of the host's account never continues a chat on its bot's own account", async () => {
  installClaudeAccountPins({
    pinOf: ({ sessionId }) => (sessionId === 'pinned' ? 'bot-account' : undefined),
    noteStarted: () => {}
  })
  const store = {
    getRecord: (id: string) => ({
      ...hostTestRestingOptionsRecord(id),
      sessionId: id,
      provider: 'claude'
    }),
    listVisibleSessionIds: () => ['pinned', 'free'],
    listBackgroundSessionIds: () => []
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: enqueue reads only the store and ticks.
  const context = {
    deps: { host: { store } },
    tick: async () => {}
  } as unknown as ConstructorParameters<typeof SelectedAccountChats>[0]
  const selected = new SelectedAccountChats(context)
  await selected.enqueue({
    provider: 'claude',
    switchedAt: 1,
    usable: () => true,
    current: () => true
  })
  expect([...selected['pending'].keys()]).toEqual(['free'])
})
