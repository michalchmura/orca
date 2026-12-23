// Which of a bot's agents has usage left: every saved account of an agent counts before the next agent does.
import { isAutomaticSwitchingOn } from '#shared/settings/automatic-account-switching'
import { deriveAccountQuotaDemand } from '../../shared/agent-accounts/next-account-in-order'
import type { AccountQuotaDemand } from '../../shared/agent-accounts/next-account-in-order'
import * as cooldowns from '../../shared/agent-accounts/account-cooldown-codec'
import type { OrderedAccountProvider } from '../../shared/agent-accounts/provider-account-order'
import { switchDestinationBlock } from '../../shared/agent-accounts/switch-destination'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { CLAUDE_SYSTEM_SIGN_IN } from '../../shared/bots/bot-claude-account'
import { applyManagedCooldownUpdates } from '../../shared/settings/account-fallback-cooldowns'
import { readPausedAccountIds } from '../../shared/settings/paused-accounts'
import {
  attemptIdentity,
  type HostUsageLimitCut
} from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import { usageLimitCutLaunch } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-relaunch'
import type { AccountSwitchStatePatch } from '../providers/accounts/automatic-account-switch'
import type { AccountSwitchSettings } from '../providers/accounts/automatic-switch-reason'
import { hostSelectionId } from '../providers/accounts/host-account-mutation-queue'

export type BotAgentRoomHost = {
  settings(): AccountSwitchSettings | undefined
  saveCooldowns(patch: AccountSwitchStatePatch): void
  /** Undefined while the account has room or is unknown; else when it frees, null when unknown. */
  spentUntil(
    provider: OrderedAccountProvider,
    account: string | null,
    demand: AccountQuotaDemand,
    now: number
  ): number | null | undefined
  /** The Claude account the bot runs on when it has one of its own. */
  claudeAccountOf(botId: string): string | undefined
  /** A Claude account a launch found signed out, beyond what its saved record says. */
  claudeAccountIsOut?(account: string): boolean
  now?: () => number
}

/** `freesAt`: when a spent agent has room again, null when no reset is known. */
export type AgentRoom = { room: true } | { room: false; freesAt: number | null }

const isMetered = (agent: string): agent is OrderedAccountProvider =>
  agent === 'claude' || agent === 'codex'

export class BotAgentRoom {
  /** Cuts already recorded: a reading that shows room again must not be overruled by them. */
  private readonly recorded = new BoundedMap<string, string>({ maxEntries: 2_000 })

  constructor(private readonly host: BotAgentRoomHost) {}

  now = (): number => this.host.now?.() ?? Date.now()

  /** `next`: only the account the bot's next turn would use. `any`: every account Orca may switch to. */
  of(
    bot: Pick<Bot, 'id'>,
    agent: string,
    model: string | undefined,
    scope: 'next' | 'any'
  ): AgentRoom {
    const settings = this.host.settings()
    if (!settings || !isMetered(agent)) {
      return { room: true }
    }
    const roster =
      (agent === 'claude' ? settings.claudeManagedAccounts : settings.codexManagedAccounts) ?? []
    const own = agent === 'claude' ? this.host.claudeAccountOf(bot.id) : undefined
    const current =
      own === undefined
        ? hostSelectionId(agent, settings)
        : own === CLAUDE_SYSTEM_SIGN_IN
          ? null
          : own
    const paused = readPausedAccountIds(settings, agent)
    const others =
      scope === 'any' && isAutomaticSwitchingOn(settings, agent)
        ? roster.filter((account) => !switchDestinationBlock(account, paused)).map(({ id }) => id)
        : []
    const demand = deriveAccountQuotaDemand({ provider: agent, ...(model ? { model } : {}) })
    const resets: number[] = []
    for (const id of new Set([current, ...others])) {
      const saved = roster.find((account) => account.id === id)
      const signedOut =
        id !== null &&
        (!saved ||
          saved.lastAuthenticatedAt <= (saved.signedOutAt ?? -Infinity) ||
          (agent === 'claude' && this.host.claudeAccountIsOut?.(id) === true))
      const until = signedOut ? null : this.host.spentUntil(agent, id, demand, this.now())
      if (until === undefined) {
        return { room: true }
      }
      if (until !== null) {
        resets.push(until)
      }
    }
    return { room: false, freesAt: resets.length ? Math.min(...resets) : null }
  }

  /** Keeps a chat's limit as its account's cooldown, so the chat does not return before it is over. */
  noteLimit(record: AgentSessionRecord, cut: HostUsageLimitCut): void {
    const settings = this.host.settings()
    const { provider, sessionId } = record
    const { signedOut } = cut
    const identity = attemptIdentity(cut)
    if (
      !settings ||
      !isMetered(provider) ||
      this.recorded.get(sessionId) === identity ||
      (signedOut && signedOut.cause !== 'quota')
    ) {
      return
    }
    this.recorded.set(sessionId, identity)
    const hit = signedOut
      ? usageLimitCutLaunch(record, signedOut.fence)
      : usageLimitCutLaunch(record, cut.fence, cut.launchAccount)
    const payer = hit.accountId
      ? cooldowns.hostCooldownPayer(provider, hit.accountId)
      : hit.route === 'system' || hostSelectionId(provider, settings) === null
        ? cooldowns.hostCooldownPayer(provider, null)
        : undefined
    if (!payer) {
      return
    }
    const now = this.now()
    const limit = signedOut
      ? { resetsAt: signedOut.resetsAt, turnEndedAt: signedOut.at }
      : { ...cut, turnEndedAt: cut.turnEndedAt ?? now }
    const updates = cooldowns.cooldownUpdatesFromCut(provider, payer, limit, now)
    const patch = applyManagedCooldownUpdates(settings, provider, updates, now)
    if (patch) {
      this.host.saveCooldowns(patch)
    }
  }
}
