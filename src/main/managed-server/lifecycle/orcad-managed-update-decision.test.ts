import { expect, it } from 'vitest'
import { emptyOrcadActivationRecord } from '../activation/orcad-activation-record'
import {
  admitOrcadRecordForIntent,
  availableManagedOrcadUpdate,
  planManagedOrcadAutoUpdate,
  planOrcadUpdateForIntent
} from './updates/orcad-managed-update-decision'

const update = { action: 'update' }
const refused = { action: 'skip', reason: 'host-newer' }

const connect = (host: string, app: string) => ({
  record: { ...emptyOrcadActivationRecord(), active: 'host-build', activeAppVersion: host },
  candidateVersion: 'app-build',
  appVersion: app,
  failedBefore: false
})

it.each([
  ['an older nq build', '1.4.316+nq.25', '1.4.316+nq.24', refused],
  ['a lower nq number with fewer digits', '1.4.316+nq.10', '1.4.316+nq.9', refused],
  ['the official version of a fork host', '1.4.316+nq.1', '1.4.316', refused],
  ['an older release with a higher nq number', '1.4.317+nq.1', '1.4.316+nq.30', refused],
  ['an older official version', '1.4.317', '1.4.316', refused],
  ['a newer nq build', '1.4.316+nq.24', '1.4.316+nq.25', update],
  ['a newer release with a lower nq number', '1.4.316+nq.30', '1.4.317+nq.1', update],
  ['a fork build of the official host version', '1.4.316', '1.4.316+nq.1', update],
  ['the same nq build', '1.4.316+nq.24', '1.4.316+nq.24', update],
  ['the same official version', '1.4.316', '1.4.316', update],
  ['a newer official version', '1.4.316', '1.4.317', update]
])('connecting from %s: host %s, app %s', (_name, host, app, expected) => {
  const input = connect(host, app)
  expect(planManagedOrcadAutoUpdate(input)).toEqual(expected)
  expect(planOrcadUpdateForIntent('update', input)).toEqual(expected)
  expect(planOrcadUpdateForIntent('force', input)).toEqual(update)
  expect(availableManagedOrcadUpdate({ ...input, deferredCandidateVersion: null })).toBe(
    expected === update ? 'app-build' : null
  )
})

it('refuses an older nq build on a stopped host too, except its own stopped build', () => {
  const stopped = { ...connect('1.4.316+nq.25', '1.4.316+nq.24') }
  const record = { ...stopped.record, active: null, previous: 'host-build' }
  expect(planManagedOrcadAutoUpdate({ ...stopped, record })).toEqual(refused)
  expect(
    planManagedOrcadAutoUpdate({ ...stopped, record: { ...record, previous: 'app-build' } })
  ).toEqual(update)
})

it('names both ways past the refusal under the host fence, and Force passes it', () => {
  const { record, candidateVersion, appVersion } = connect('1.4.316+nq.25', '1.4.316+nq.24')
  for (const intent of ['connect', 'update'] as const) {
    const refusal = admitOrcadRecordForIntent(intent, appVersion)(record, candidateVersion)
    expect(refusal).toContain('1.4.316+nq.25')
    expect(refusal).toMatch(/Update this Orca, or use Force/)
  }
  expect(admitOrcadRecordForIntent('force', appVersion)(record, candidateVersion)).toBeNull()
})
