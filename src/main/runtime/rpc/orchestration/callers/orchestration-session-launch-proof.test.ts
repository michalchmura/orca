import { expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-record'
import { provesSessionLaunch } from './orchestration-session-caller'

const owned = (spawnToken: string | null) =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only the lease's owner process.
  ({
    lease: {
      ownerProcess:
        spawnToken === null ? null : { hostId: 'h', pid: 1, processStartTimeMs: null, spawnToken }
    }
  }) as unknown as AgentSessionRecord

it('takes a session id as its agent only with that launch secret', () => {
  expect(provesSessionLaunch(owned('spawn-secret-1'), 'spawn-secret-1')).toBe(true)
  // A worker that knows the coordinator id, but not its secret.
  expect(provesSessionLaunch(owned('spawn-secret-1'), undefined)).toBe(false)
  expect(provesSessionLaunch(owned('spawn-secret-1'), 'spawn-secret-2')).toBe(false)
  expect(provesSessionLaunch(owned('spawn-secret-1'), 'spawn-secret-1x')).toBe(false)
  // A released chat has no process to prove.
  expect(provesSessionLaunch(owned(null), 'spawn-secret-1')).toBe(false)
  expect(provesSessionLaunch(owned(''), '')).toBe(false)
})
