// Automatic switching for a bot with a Claude account of its own: it moves that bot, never the host.
import { effectiveCutCooldownResetAt } from '../../../../shared/agent-accounts/account-cooldown-codec'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  claudeChatLane,
  type ClaudeAccountLane
} from '../../../claude-accounts/profiles/routing/claude-account-pins'
import type { ManagedAccountLane } from '../../../providers/accounts/automatic-switch-reason'
import type { switchAccountAfterLimit } from '../../../providers/accounts/automatic-account-switch'
import type {
  AutomaticAccountSwitchCut,
  AutomaticSwitchAdapter
} from '../../../providers/accounts/automatic-switch-adapter'

/** The host's Claude adapter with one of its own per bot, kept so a bot's switches never overlap. */
export function withLaneAdapters(
  create: (lane?: ClaudeAccountLane) => AutomaticSwitchAdapter
): AutomaticSwitchAdapter {
  const adapters = new Map<string, AutomaticSwitchAdapter>()
  const ownFor = (record: AgentSessionRecord): AutomaticSwitchAdapter | undefined => {
    const lane = claudeChatLane(record)
    if (!lane) {
      return undefined
    }
    const adapter = adapters.get(lane.key) ?? create(lane)
    adapters.set(lane.key, adapter)
    return adapter
  }
  return { ...create(), ownFor }
}

type SwitchDeps = Parameters<typeof switchAccountAfterLimit>[1]

/** Whose selection a switch reads and moves: the bot's in `lane`, else the host's. */
export function switchedSelection(
  lane: ClaudeAccountLane | undefined,
  accounts: ManagedAccountLane,
  cuts: readonly AutomaticAccountSwitchCut[],
  host: {
    accountMutationIdle: () => boolean
    selectHostAccountIfIdle: SwitchDeps['select']
  }
): Pick<SwitchDeps, 'lane' | 'select'> {
  if (!lane) {
    return {
      lane: accounts,
      select: (id, beforeCommit) => host.selectHostAccountIfIdle(id, beforeCommit)
    }
  }
  return {
    lane: { ...accounts, hostId: lane.accountId },
    select: async (id, beforeCommit) => {
      beforeCommit(host.accountMutationIdle)
      const limits = cuts.map(({ id: sessionId, record, cut }) => ({
        sessionId,
        resetsAt: effectiveCutCooldownResetAt(cut, Date.now()),
        ...(record?.options?.model ? { model: record.options.model } : {})
      }))
      lane.select(id, limits)
      return { activeAccountId: id }
    }
  }
}
