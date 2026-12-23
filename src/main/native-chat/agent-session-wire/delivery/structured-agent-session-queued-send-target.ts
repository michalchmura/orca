import type { QueuedMessageRow } from '../../agent-session-journal/queued-messages/queued-message-table'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { isAgentSessionProviderSwitchReleased } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { clientTargetFields } from '../../agent-session-journal/journal-sql-turn-pick'
import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'

/** A queued card's send target, judged as a pick by what the card itself picked: a retry adds the
 *  chat's options to it. */
export function queuedSendTargetFields(
  { deps }: Pick<StructuredAgentSessionMutationContext, 'deps'>,
  record: AgentSessionRecord | null,
  row: QueuedMessageRow,
  targetSelection: QueuedMessageRow['targetSelection']
) {
  const staged = row.state === 'returned' ? record?.stagedTargetSelection : undefined
  const picked =
    (deps.isProviderSwitchReleased?.() ?? isAgentSessionProviderSwitchReleased())
      ? (staged ?? row.targetSelection)
      : undefined
  return clientTargetFields(targetSelection, record?.provider, picked)
}
