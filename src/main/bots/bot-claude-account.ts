// Whose Claude account a chat or terminal runs on: the bot it belongs to, however deep below it.
import type { Bot } from '../../shared/bot-types'
import { CLAUDE_SYSTEM_SIGN_IN } from '../../shared/bots/bot-claude-account'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { botOfHomeWorkspace } from '../../shared/bots/workspaces/bot-homes'
import { isStructuredWorkerHandle } from '../../shared/orchestration/workers/structured-worker-handle'
import { physicalWorkspaceOf } from '../../shared/workspace/identity/person-workspace-key'
import {
  installClaudeAccountPins,
  type ClaudeAccountLane,
  type ClaudeAccountPlace
} from '../claude-accounts/profiles/routing/claude-account-pins'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { DispatchCreator } from '../runtime/orchestration/db/dispatch-depth'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { getActiveRpcAgentSessionId } from '../runtime/rpc/callers/active-call'
import { groupHomeMemberBot } from './groups/bot-group-runtime-registry'
import { BotClaudeStandIns, type BotClaudeStandInHost } from './bot-claude-stand-in'
import { noteBotAccountMove } from './bot-claude-account-note'
import { botOwnerOf, type BotWorkspacePlaceStore } from './workspaces/bot-workspace-place'

const TERMINAL_REFUSAL =
  'This bot runs on a Claude account of its own, so its Claude agents start as chats here, not in a terminal. Start it as a chat, or use another agent.'
const REMOTE_REFUSAL =
  "This bot runs on a Claude account of its own, which is saved on this computer. A Claude worker on another server would use that server's account. Start it here, or name another agent with --agent. No effects were applied."

type StartedChat = { bot_id: string }

/** Chats by the bot that started them, written only while some bot has an account of its own. */
class StartedBotChats {
  constructor(private readonly db: OrchestrationDb['db']) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS claude_account_bot_chats (session_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL)'
    )
  }

  botOf(sessionId: string): string | undefined {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the table above pins bot_id as TEXT NOT NULL.
    const row = this.db
      .prepare('SELECT bot_id FROM claude_account_bot_chats WHERE session_id = ?')
      .get(sessionId) as StartedChat | undefined
    return row?.bot_id
  }

  /** The first record wins: a chat keeps the bot that started it. */
  add(sessionId: string, botId: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO claude_account_bot_chats (session_id, bot_id) VALUES (?, ?)')
      .run(sessionId, botId)
  }
}

export class BotClaudeAccounts {
  private readonly started = new WeakMap<OrchestrationDb, StartedBotChats>()
  private readonly standIns: BotClaudeStandIns | undefined
  /** The account each chat was last told it runs on. */
  private readonly told = new BoundedMap<string, string>({ maxEntries: 2_000 })

  constructor(
    private readonly runtime: OrcaRuntimeService,
    private readonly bots: () => readonly Bot[],
    private readonly store: () => BotWorkspacePlaceStore | null,
    /** Absent, a bot stays on its own account and stops with it. */
    standInHost?: BotClaudeStandInHost
  ) {
    this.standIns = standInHost && new BotClaudeStandIns(standInHost)
    installClaudeAccountPins(this)
  }

  private active(): boolean {
    return this.bots().some((bot) => bot.claudeAccountId)
  }

  /** The account of the bot a place belongs to; undefined follows the host selection. */
  pinOf(place: ClaudeAccountPlace): string | undefined {
    return this.active() ? this.accountOf(this.botOfPlace(place)) : undefined
  }

  private ownAccountOf(botId: string | undefined): string | undefined {
    return botId ? this.bots().find((bot) => bot.id === botId)?.claudeAccountId : undefined
  }

  /** The bot's own account, or the one standing in for it. */
  accountOf(botId: string | undefined): string | undefined {
    const own = this.ownAccountOf(botId)
    return botId && own ? (this.standIns?.accountFor(botId, own) ?? own) : undefined
  }

  /** Whether a saved account is removed or has no usable sign-in, as far as Orca has seen. */
  isOut(account: string): boolean {
    return this.standIns?.isOut(account) === true
  }

  /** The account standing in for the bot's own one, for people to read; undefined on its own. */
  standInLabel(botId: string): string | undefined {
    const account = this.accountOf(botId)
    return account && account !== this.ownAccountOf(botId)
      ? this.standIns?.label(account)
      : undefined
  }

  /** How automatic switching moves the bot a place belongs to. */
  laneOf(place: ClaudeAccountPlace): ClaudeAccountLane | undefined {
    const botId = this.active() ? this.botOfPlace(place) : undefined
    const own = this.ownAccountOf(botId)
    const { standIns } = this
    if (!botId || !own || !standIns) {
      return undefined
    }
    return {
      key: botId,
      accountId: () => {
        const account = this.accountOf(botId)
        return account === undefined || account === CLAUDE_SYSTEM_SIGN_IN ? null : account
      },
      select: (accountId, limits) => {
        const last = limits.toSorted((a, b) => b.resetsAt - a.resetsAt)[0]
        standIns.moveTo(botId, own, accountId, last ?? { resetsAt: 0 })
        // The switch writes these chats' notes itself.
        limits.forEach(({ sessionId }) => this.told.set(sessionId, accountId))
      }
    }
  }

  async replaceUnusable(place: ClaudeAccountPlace, pin: string): Promise<string | undefined> {
    const botId = this.botOfPlace(place)
    const own = this.ownAccountOf(botId)
    const next = botId && own ? await this.standIns?.replaceUnusable(botId, own, pin) : undefined
    if (next && place.sessionId) {
      this.told.set(place.sessionId, next)
      const { standIns } = this
      noteBotAccountMove(place.sessionId, { from: standIns!.label(pin), to: standIns!.label(next) })
    }
    return next
  }

  /** Tells a chat that moves with its bot, or back to the bot's own account. */
  noteLaunch(sessionId: string, account: string): void {
    const launched = readAgentSessionRecordStore()?.getRecord(sessionId)?.launchedAccount
    const before =
      this.told.get(sessionId) ??
      (launched?.route === 'system' ? CLAUDE_SYSTEM_SIGN_IN : launched?.accountId)
    this.told.set(sessionId, account)
    if (this.standIns && before !== undefined && before !== account) {
      noteBotAccountMove(sessionId, { to: this.standIns.label(account) })
    }
  }

  private startedIn(db: OrchestrationDb): StartedBotChats {
    const known = this.started.get(db) ?? new StartedBotChats(db.db)
    this.started.set(db, known)
    return known
  }

  private botOfPlace(
    { workspaceId: key, sessionId }: ClaudeAccountPlace,
    seen = new Set<string>()
  ): string | undefined {
    const workspaceId = physicalWorkspaceOf(key)
    const db = sessionId ? this.runtime.parts.orchestration.getExistingOrchestrationDb() : null
    const root = sessionId && createChatOrcaSessionIdResolver()(sessionId)
    const started = db && root ? this.startedIn(db).botOf(root) : undefined
    if (started) {
      return started
    }
    const home =
      botOfHomeWorkspace(this.bots(), workspaceId)?.id ??
      groupHomeMemberBot(this.runtime, workspaceId, sessionId)?.botId
    if (home) {
      return home
    }
    // A worker from before its bot had an account: the Dispatch that created its chat names it.
    const worker = db && root ? firstDispatchOf(db, root) : undefined
    const starter = db && worker ? this.botOfDispatch(db, worker, seen) : undefined
    if (starter) {
      return starter
    }
    const owner = botOwnerOf(this.store(), { workspaceId })
    return owner?.kind === 'bot' && owner.how !== 'handed-over' ? owner.botId : undefined
  }

  private botOfChat(sessionId: string, seen?: Set<string>): string | undefined {
    const workspaceId = readAgentSessionRecordStore()?.getRecord(sessionId)?.location.workspaceId
    return this.botOfPlace({ workspaceId: workspaceId ?? '', sessionId }, seen)
  }

  /** A follow-up stays with its worker's bot, whoever sent it; else the bot that started it. */
  private botOfDispatch(
    db: OrchestrationDb,
    dispatchId: string | null,
    seen = new Set<string>()
  ): string | undefined {
    const row =
      dispatchId && !seen.has(dispatchId) ? db.dispatches.getDispatchContextById(dispatchId) : null
    if (!row || !dispatchId) {
      return undefined
    }
    seen.add(dispatchId)
    return (
      this.botOfDispatch(db, row.follow_up_of_dispatch_id, seen) ??
      (row.creator_orca_session_id
        ? this.botOfChat(row.creator_orca_session_id, seen)
        : undefined) ??
      this.botOfDispatch(db, row.creator_dispatch_id, seen) ??
      this.botOfDispatch(db, row.retry_of_dispatch_id, seen)
    )
  }

  /** Installs the chat host, which says whose chat started the worker, then records its bot. */
  async noteWorkerStarted(sessionId: string, dispatchId: string): Promise<void> {
    await this.runtime.parts.chatHost.ensureStructuredAgentSessionHost()
    this.noteStarted(sessionId, dispatchId)
  }

  /** Binds a chat to the bot that starts it, before the chat's account is first read. */
  noteStarted(sessionId: string, dispatchId?: string): void {
    if (!this.active()) {
      return
    }
    const db = this.runtime.parts.orchestration.getOrchestrationDb()
    const caller = getActiveRpcAgentSessionId()
    const botId = dispatchId
      ? this.botOfDispatch(db, dispatchId)
      : caller && !readAgentSessionRecordStore()?.getRecord(sessionId)
        ? this.botOfChat(caller)
        : undefined
    if (botId) {
      this.startedIn(db).add(sessionId, botId)
    }
  }

  /** The account a terminal's `claude` runs on. An agent of a bot with its own account starts no
   *  Claude terminal where that account would be lost on a restart, or on another computer. */
  pinOfTerminal(place: {
    workspaceId: string | undefined
    claude: boolean
    remote: boolean
  }): string | undefined {
    if (!this.active()) {
      return undefined
    }
    const own = place.workspaceId ? this.pinOf({ workspaceId: place.workspaceId }) : undefined
    const caller = getActiveRpcAgentSessionId()
    const pin = own ?? (caller ? this.accountOf(this.botOfChat(caller)) : undefined)
    if (pin && place.claude && (place.remote || !own)) {
      throw new Error(TERMINAL_REFUSAL)
    }
    return pin
  }

  /** A Claude worker of such a bot runs as a chat, whose bot is recorded; never in a terminal. */
  refuseTerminalWorker(dispatchId: string, agent: string | undefined): void {
    if (agent === 'claude' && this.active()) {
      const botId = this.botOfDispatch(
        this.runtime.parts.orchestration.getOrchestrationDb(),
        dispatchId
      )
      if (this.accountOf(botId)) {
        throw new OrchestrationError('agent_unconfigured', TERMINAL_REFUSAL)
      }
    }
  }

  /** The bot whose chat or worker, at any depth, starts a worker. */
  starterOf(creator: DispatchCreator): string | undefined {
    if (creator.kind === 'system') {
      return undefined
    }
    const db = this.runtime.parts.orchestration.getOrchestrationDb()
    return (
      (creator.orcaSessionId ? this.botOfChat(creator.orcaSessionId) : undefined) ??
      this.botOfDispatch(db, db.dispatchDepth.resolveCreatorDispatchId(creator))
    )
  }

  refuseRemoteWorker(creator: DispatchCreator, agent: string | undefined): void {
    if ((agent ?? 'claude') !== 'claude' || creator.kind === 'system' || !this.active()) {
      return
    }
    if (this.accountOf(this.starterOf(creator))) {
      throw new OrchestrationError('agent_unconfigured', REMOTE_REFUSAL, { effectsApplied: false })
    }
  }
}

/** The Dispatch a worker chat was created for; null for a chat that was only given work. */
function firstDispatchOf(db: OrchestrationDb, sessionId: string): string | null {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: both columns are TEXT in the schema.
  const row = db.db
    .prepare(
      'SELECT id, assignee_handle FROM dispatch_contexts WHERE assignee_orca_session_id = ? ORDER BY rowid LIMIT 1'
    )
    .get(sessionId) as { id: string; assignee_handle: string | null } | undefined
  return row && isStructuredWorkerHandle(row.assignee_handle) ? row.id : null
}
