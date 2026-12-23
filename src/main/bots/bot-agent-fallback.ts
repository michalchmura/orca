// Moves a bot's chat to its next fallback agent when its current one hits a usage limit.
import type { Bot, BotLastFallback } from '../../shared/bot-types'
import { isBotAgent } from '../../shared/bot-types'
import { remainingBotFallbackEntries } from '../../shared/bots/bot-fallback-agents'
import type { SharedFallbackAgentsSettings } from '../../shared/settings/shared-fallback-agents'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type {
  UsageLimitFallbackEntry,
  UsageLimitFallbackFrom,
  UsageLimitProviderFallback
} from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-fallback-types'
import type { StructuredAgentSessionTargetSelection } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { BotAgentRouting } from './bot-agent-routing'
import type { BotController } from './core/bot-controller'
import type { BotLookAroundStore } from './look-around/bot-look-around-store'

export type BotAgentFallbackDeps = {
  botOfRecord: (record: AgentSessionRecord) => Bot | null
  bots: Pick<BotController, 'update'>
  /** Look around and Tidy-up chats never move: they run on the agent they were started on. */
  lookAround?: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp'>
  /** The host's settings, for the shared list a bot in `shared` mode follows. */
  getSettings?: () => SharedFallbackAgentsSettings
  now?: () => number
  /** Which agents have usage left, and what the chat is told; absent, a chat only moves forward. */
  agentRouting?: BotAgentRouting
  /** The bot's own agent with its launch choices, where a chat returns to. */
  ownTarget?: (bot: Bot) => StructuredAgentSessionTargetSelection
}

type PendingMove = {
  to: UsageLimitFallbackEntry
  from?: UsageLimitFallbackFrom
  clientMessageId: string
}

export function createBotAgentFallback(deps: BotAgentFallbackDeps) {
  const now = deps.now ?? Date.now
  // Keyed to the fallback send itself, so a late commit stays Orca's and no other switch claims it.
  const pending = new Map<string, PendingMove>()
  const record = async (
    sessionId: string,
    bot: Bot,
    move: PendingMove,
    previousProvider?: string
  ): Promise<boolean> => {
    const from = move.from?.agent ?? previousProvider
    if (from === undefined || !isBotAgent(from) || !isBotAgent(move.to.agent)) {
      return false
    }
    const lastFallback: BotLastFallback = {
      from,
      to: move.to.agent,
      at: now(),
      sessionId,
      ...(move.from?.model ? { fromModel: move.from.model } : {}),
      ...(move.from?.effort ? { fromEffort: move.from.effort } : {}),
      ...(move.to.model ? { toModel: move.to.model } : {}),
      ...(move.to.effort ? { toEffort: move.to.effort } : {})
    }
    await deps.bots.update(bot.id, { lastFallback })
    return true
  }
  const { agentRouting: routing, ownTarget } = deps
  const movableBot = (session: AgentSessionRecord): Bot | null => {
    const bot = deps.botOfRecord(session)
    return !bot ||
      bot.paused ||
      deps.lookAround?.botOfLook(session.sessionId) ||
      deps.lookAround?.botOfTidyUp(session.sessionId)
      ? null
      : bot
  }
  const remaining = (session: AgentSessionRecord, bot: Bot) =>
    remainingBotFallbackEntries(
      bot,
      {
        agent: session.provider,
        model: session.options?.model,
        effort: session.options?.effort
      },
      deps.getSettings?.()
    )
  const fallback: UsageLimitProviderFallback = {
    candidates: (session) => {
      const bot = movableBot(session)
      if (!bot) {
        return []
      }
      const entries = remaining(session, bot)
      return routing && ownTarget ? routing.open(session, bot, entries, ownTarget(bot)) : entries
    },
    limited: (session, cut) => {
      const bot = movableBot(session)
      if (bot && routing?.explains(bot)) {
        routing.noteLimit(session, cut)
      }
    },
    waits: (session, cut) => {
      const bot = movableBot(session)
      if (bot) {
        routing?.waits(session, bot, cut)
      }
    },
    explains: (session) => {
      const bot = movableBot(session)
      return bot !== null && routing?.explains(bot) === true
    },
    begin: (sessionId, to, clientMessageId, from) => {
      pending.set(sessionId, { to, clientMessageId, ...(from ? { from } : {}) })
    },
    sent: (session, clientMessageId) => {
      const move = pending.get(session.sessionId)
      const bot = deps.botOfRecord(session)
      // A move to another agent is recorded once its harness switch commits, when that agent runs;
      // one to another model of the same agent never switches, so its taken send records it.
      if (
        !move ||
        move.clientMessageId !== clientMessageId ||
        move.from?.agent !== move.to.agent ||
        !bot
      ) {
        return
      }
      pending.delete(session.sessionId)
      void record(session.sessionId, bot, move).catch((error: unknown) => {
        console.warn('[bots] the fallback move could not be recorded', bot.id, error)
      })
    },
    abort: (sessionId) => {
      pending.delete(sessionId)
    }
  }
  return {
    fallback,
    /** Where the chat's next own turn goes when its agent has no usage left, or its bot's has again. */
    nextTurn(session: AgentSessionRecord): StructuredAgentSessionTargetSelection | undefined {
      const bot = session.defaultSwitchDismissedAt === undefined ? movableBot(session) : null
      return bot && routing && ownTarget
        ? routing.nextTurn(session, bot, remaining(session, bot), ownTarget(bot))
        : undefined
    },
    /** The chat just switched agent: whether a usage limit caused it, which is then recorded on the
     *  bot as the agent that ran. The bot's own agent is never changed by it. */
    async switched(
      session: AgentSessionRecord,
      previousProvider: string | undefined,
      clientMessageId?: string
    ): Promise<boolean> {
      const move = pending.get(session.sessionId)
      const bot = deps.botOfRecord(session)
      const named = routing?.takeNamed(session) === true
      if (!move || clientMessageId === undefined || move.clientMessageId !== clientMessageId) {
        if (bot) {
          routing?.switched(session, bot, named)
        }
        return (
          named &&
          bot !== null &&
          previousProvider !== undefined &&
          isBotAgent(session.provider) &&
          record(
            session.sessionId,
            bot,
            { to: { agent: session.provider, ...session.options }, clientMessageId: '' },
            previousProvider
          )
        )
      }
      pending.delete(session.sessionId)
      if (move.to.agent !== session.provider || !bot || previousProvider === undefined) {
        return false
      }
      routing?.switched(session, bot, true)
      return record(session.sessionId, bot, move, previousProvider)
    }
  }
}
