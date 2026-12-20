import type { AgentJournalRenderItem } from '../agent-session/journal/agent-session-journal-types'

/** Whether the host recorded its own user typing this message in Orca. `authorType: 'human'` is also
 *  what a message without any record reads as, and one the orca CLI, a connector or another
 *  account's device sent. */
export function typedInOrcaByItsUser({ body }: Pick<AgentJournalRenderItem, 'body'>): boolean {
  if (
    body.kind !== 'message' ||
    body.role !== 'user' ||
    body.from !== undefined ||
    body.origin !== undefined ||
    body.memorySource !== undefined
  ) {
    return false
  }
  const { typedBy } = body
  return typedBy?.by === 'host' || (typedBy?.by === 'device' && typedBy.own !== false)
}
