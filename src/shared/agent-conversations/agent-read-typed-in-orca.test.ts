import { expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../agent-session/journal/agent-session-journal-types'
import { agentChatEntryOf } from './agent-chat-entries'
import { typedInOrcaByItsUser } from './agent-read-typed-in-orca'

const read = (body: Partial<AgentJournalMessageItem>) => {
  const item = {
    itemId: 'orca:m',
    revision: 1,
    sequence: 1,
    observedAt: 1_000,
    body: {
      kind: 'message' as const,
      role: 'user' as const,
      blocks: [{ type: 'text' as const, text: 'hi' }],
      ...body
    }
  }
  return [agentChatEntryOf(item, () => false)?.authorType, typedInOrcaByItsUser(item)]
}

it('tells what the host saw its user type from everything else that reads as human', () => {
  expect(read({ typedBy: { by: 'host' } })).toEqual(['human', true])
  expect(read({ typedBy: { by: 'device', deviceId: 'd' } })).toEqual(['human', true])

  // Never recorded, another agent's CLI, another account's device, Slack, and Orca's own continue.
  expect(read({})).toEqual(['human', false])
  expect(read({ typedBy: { by: 'agent' } })).toEqual(['human', false])
  expect(read({ typedBy: { by: 'device', deviceId: 'd', own: false } })).toEqual(['human', false])
  expect(read({ origin: 'connector' })).toEqual(['human', false])
  expect(read({ origin: 'restart-continuation', typedBy: { by: 'host' } })).toEqual([
    'human',
    false
  ])
})
