/* oxlint-disable typescript/consistent-type-assertions -- SAFETY: fixtures supply only the fields the fallback runner reads. */
import { expect, it } from 'vitest'
import type { HostUsageLimitCut } from './structured-agent-session-usage-limit-chain'
import { UsageLimitProviderFallbackRunner } from './structured-agent-session-usage-limit-fallback'

const NOW = 1_800_000_000_000
const limited: HostUsageLimitCut = {
  turnItemId: 'turn-1',
  resetsAt: NOW + 1000,
  turnEndedAt: NOW - 1000,
  chain: 0,
  fence: 7
}

async function sentAgents(
  cut: HostUsageLimitCut,
  hold: false | 'pending' | 'moved' | 'held',
  on = true,
  passesAt = [NOW]
) {
  let now = NOW
  const sent: string[] = []
  const record = {
    sessionId: 'chat',
    provider: 'claude',
    lease: { runtimeFence: 7 },
    location: { workspaceId: 'w', executionHostId: 'local' }
  }
  const deps = {
    sessions: new Map([['chat', {}]]),
    accountSwitch: {
      holdsEnd: () => (hold === 'held' ? false : hold),
      isMoved: () => hold === 'held' || hold === 'moved'
    },
    host: {
      logger: { warn: () => {} },
      usageLimitAutoContinue: {
        isWorkspaceAsleep: () => false,
        isAutomaticAccountSwitchingOn: () => on
      },
      usageLimitProviderFallback: {
        candidates: () => [{ agent: 'codex' }],
        begin: () => {},
        abort: () => {}
      },
      store: {
        hostId: 'local',
        isSessionTabVisible: () => true,
        isSessionInBackground: () => false,
        getRecord: () => record
      }
    },
    send: async (params: { targetSelection?: { agent: string } }) => {
      sent.push(params.targetSelection!.agent)
      return { ok: true }
    },
    publish: () => {},
    now: () => now
  }
  const cold = { has: () => true, read: async () => cut, readForSweep: async () => cut }
  const runner = new UsageLimitProviderFallbackRunner(
    deps as unknown as ConstructorParameters<typeof UsageLimitProviderFallbackRunner>[0],
    cold as unknown as ConstructorParameters<typeof UsageLimitProviderFallbackRunner>[1],
    (_id, read) => read,
    new Map()
  )
  for (now of passesAt) {
    await runner.remaining(['chat'])
  }
  return sent
}

it('waits for the switch to another account of the same agent before it moves to the next agent', async () => {
  expect(await sentAgents(limited, 'pending')).toEqual([])
  expect(await sentAgents(limited, 'moved')).toEqual([])
  expect(await sentAgents(limited, false)).toEqual(['codex'])
})

it('gives a switch that open work holds up half an hour', async () => {
  const minutes = (n: number) => NOW + n * 60_000
  expect(await sentAgents(limited, 'held', true, [NOW, minutes(29)])).toEqual([])
  expect(await sentAgents(limited, 'held', true, [NOW, minutes(29), minutes(30)])).toEqual([
    'codex'
  ])
})

it('moves on when the account it was switched to failed as well', async () => {
  const failed = {
    ...limited,
    signedOut: { at: NOW - 500, fence: 8, cause: 'signed-out' as const }
  }
  expect(await sentAgents(failed, 'pending')).toEqual([])
  expect(await sentAgents(failed, false)).toEqual(['codex'])
  expect(await sentAgents(failed, false, false)).toEqual([])
})
