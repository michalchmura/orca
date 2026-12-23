// Where a bot's chat runs its next turn: its own agent while that has usage, else the next in its list.
import { agentHostName } from '../../shared/agent-launch/catalog/agent-host-name'
import { customAcpAgentConfigFor } from '../acp/launch/custom-acp-launch-registry'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionTargetSelection } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { isBotAgent, type Bot } from '../../shared/bot-types'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { effectiveBotFallbackEntries } from '../../shared/bots/bot-fallback-agents'
import { fallbackEntryTarget } from '../../shared/settings/fallback-agent-entries'
import type { SharedFallbackAgentsSettings } from '../../shared/settings/shared-fallback-agents'
import type { HostUsageLimitCut } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import type { UsageLimitFallbackEntry } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-fallback-types'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { BotAgentRoom } from './bot-agent-room'

type Database = OrchestrationDb['db']

const nameOf = (agent: string): string =>
  customAcpAgentConfigFor(agent)?.name ?? agentHostName(agent)

export type BotAgentRoutingDeps = {
  room: BotAgentRoom
  database(create: boolean): Database | null
  tell(sessionId: string, id: string, text: string): void
  settings(): SharedFallbackAgentsSettings | undefined
}

let installed: BotAgentRouting | undefined

/** Set by the runtime that knows its agents' usage; absent, a chat only moves forward through its list. */
export function setBotAgentRouting(routing: BotAgentRouting | undefined): void {
  installed = routing
}

export const installedBotAgentRouting = (): BotAgentRouting | undefined => installed

function whenText(at: number, now: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  })
  return at - now < 20 * 60 * 60_000
    ? time
    : `${time} on ${date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`
}

export class BotAgentRouting {
  /** Chats Orca took off their bot's own agent, by the agent they run on; a person's switch is not here. */
  private moved: Map<string, string> | undefined

  /** The agent `nextTurn` last named for a chat, until its switch commits. */
  private readonly named = new BoundedMap<string, string>({ maxEntries: 2_000 })

  constructor(private readonly deps: BotAgentRoutingDeps) {}

  noteLimit(record: AgentSessionRecord, cut: HostUsageLimitCut): void {
    this.deps.room.noteLimit(record, cut)
  }

  private load(): Map<string, string> {
    if (this.moved) {
      return this.moved
    }
    const db = this.deps.database(false)
    if (!db) {
      return new Map()
    }
    db.exec(
      'CREATE TABLE IF NOT EXISTS bot_chats_on_fallback_agent (session_id TEXT PRIMARY KEY, agent TEXT NOT NULL)'
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the table above pins both columns.
    const rows = db.prepare('SELECT session_id, agent FROM bot_chats_on_fallback_agent').all() as {
      session_id: string
      agent: string
    }[]
    this.moved = new Map(rows.map((row) => [row.session_id, row.agent]))
    return this.moved
  }

  private isAway(record: AgentSessionRecord, bot: Bot): boolean {
    return record.provider !== bot.agent && this.load().get(record.sessionId) === record.provider
  }

  private list(bot: Bot) {
    return effectiveBotFallbackEntries(bot, this.deps.settings())
  }

  /** `candidates` for a limited chat: its bot's own agent once that has room, then those not known spent. */
  open(
    record: AgentSessionRecord,
    bot: Bot,
    remaining: readonly UsageLimitFallbackEntry[],
    own: StructuredAgentSessionTargetSelection
  ): UsageLimitFallbackEntry[] {
    const { room } = this.deps
    const open = remaining.filter(
      (entry) =>
        entry.agent === record.provider || room.of(bot, entry.agent, entry.model, 'any').room
    )
    const { model, effort } = own.options ?? {}
    return this.isAway(record, bot) && room.of(bot, bot.agent, model, 'any').room
      ? [{ agent: own.agent, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }, ...open]
      : open
  }

  /** The agent a new turn goes to when it is not the one the chat runs on. */
  nextTurn(...args: Parameters<BotAgentRouting['targetOf']>) {
    const target = this.targetOf(...args)
    const { sessionId } = args[0]
    if (target) {
      this.named.set(sessionId, target.agent)
    } else {
      this.named.delete(sessionId)
    }
    return target
  }

  /** Whether the switch that just committed is the one `nextTurn` asked for. */
  takeNamed(record: AgentSessionRecord): boolean {
    const named = this.named.get(record.sessionId)
    this.named.delete(record.sessionId)
    return named === record.provider
  }

  private targetOf(
    record: AgentSessionRecord,
    bot: Bot,
    remaining: readonly UsageLimitFallbackEntry[],
    own: StructuredAgentSessionTargetSelection
  ): StructuredAgentSessionTargetSelection | undefined {
    const { room } = this.deps
    if (this.isAway(record, bot)) {
      return room.of(bot, bot.agent, own.options?.model, 'next').room ? own : undefined
    }
    if (
      record.provider !== bot.agent ||
      room.of(bot, bot.agent, record.options?.model, 'any').room
    ) {
      return undefined
    }
    const next = remaining.find(
      (entry) => entry.agent !== bot.agent && room.of(bot, entry.agent, entry.model, 'any').room
    )
    return next && fallbackEntryTarget(next)
  }

  /** The chat now runs on `record.provider`; `byOrca` when a limit or its end caused it. */
  switched(record: AgentSessionRecord, bot: Bot, byOrca: boolean): void {
    const { sessionId, provider } = record
    const away = byOrca && provider !== bot.agent
    if (!away && !this.load().has(sessionId)) {
      return
    }
    const db = this.deps.database(true)
    this.load()
    if (away) {
      db?.prepare(
        'INSERT OR REPLACE INTO bot_chats_on_fallback_agent (session_id, agent) VALUES (?, ?)'
      ).run(sessionId, provider)
      this.moved?.set(sessionId, provider)
    } else {
      db?.prepare('DELETE FROM bot_chats_on_fallback_agent WHERE session_id = ?').run(sessionId)
      this.moved?.delete(sessionId)
    }
    if (byOrca) {
      const own = nameOf(bot.agent)
      this.deps.tell(
        sessionId,
        `bot-agent:${this.deps.room.now()}`,
        away
          ? `No ${own} account can take this now, so this chat goes on with ${nameOf(provider)}. It returns to ${own} once that has room.`
          : `${own} has room again, so this chat is back on it.`
      )
    }
  }

  /** Whether Orca explains this chat's limits with the bot's whole list, not one agent's accounts. */
  explains(bot: Bot): boolean {
    return this.list(bot).length > 0
  }

  /** Nothing in the bot's list has room: says what the chat waits for, once per limit. */
  waits(record: AgentSessionRecord, bot: Bot, cut: HostUsageLimitCut): void {
    const { room } = this.deps
    const agents = [...new Set([bot.agent, ...this.list(bot).map(({ agent }) => agent)])]
    const rooms = agents.map((agent) => ({ agent, ...room.of(bot, agent, undefined, 'any') }))
    const spent = rooms.flatMap((entry) => (entry.room ? [] : [entry]))
    if (!isBotAgent(record.provider) || spent.length < rooms.length || spent.length < 2) {
      return
    }
    const first = spent
      .flatMap(({ agent, freesAt }) => (freesAt === null ? [] : [{ agent, freesAt }]))
      .toSorted((a, b) => a.freesAt - b.freesAt)[0]
    const names = spent.map(({ agent }) => nameOf(agent))
    this.deps.tell(
      record.sessionId,
      `bot-agent-wait:${cut.turnItemId}`,
      `${names.slice(0, -1).join(', ')} and ${names.at(-1)} are out of usage. This chat goes on by itself ${
        first
          ? `at ${whenText(first.freesAt, room.now())}, when ${nameOf(first.agent)} resets first`
          : 'once one of them has room'
      }.`
    )
  }
}
