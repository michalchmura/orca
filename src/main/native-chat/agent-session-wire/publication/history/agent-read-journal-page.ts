import {
  AGENT_READ_MAX_WINDOWS,
  type AgentReadEntry,
  type AgentReadRetry
} from '#shared/agent-conversations/agent-conversation-contracts'
import type { AgentSessionTurnActivity } from '#shared/agent-session/agent-session-turn-activity-wire'
import { typedInOrcaByItsUser } from '../../../../../shared/agent-conversations/agent-read-typed-in-orca'
import {
  agentChatEntryOf,
  agentReadEntryMeta
} from '../../../../../shared/agent-conversations/agent-chat-entries'
import {
  AGENT_SESSION_HISTORY_MAX_LIMIT,
  type AgentSessionHistoryPage,
  type AgentSessionLatestTurn
} from '../../../../../shared/agent-session/agent-session-wire'
import { isAgentSessionContextClear } from '../../../../../shared/agent-session/conversation-context/agent-session-context-clear'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalCardReturnedItemIds } from '../../../../../shared/agent-session/requests/agent-session-queued-submission'
import { isRootAgentJournalItem } from '../../../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentStatusState } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { readAgentJournalTurnOutcome } from '../../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { SqlAgentSessionJournal } from '../../../agent-session-journal/store/journal-sql-store'
import type { LiveTextRead } from '../../journal-ingress/structured-agent-session-event-sink'
import { agentReadOpenPrompt } from './agent-read-open-prompt'
import { replaceWrappedDispatchCapabilities } from '../../../../runtime/orchestration/terminal-authority/views/worker-terminal-redaction'
import { withSubscriberLiveText } from '../subscribers/agent-session-subscriber-live-text'
import { readAgentSessionHistoryFrame } from './agent-session-history-page'
import { CLIENT_HISTORY_READER } from './agent-session-item-wire-form'
import {
  HISTORY_PAGE_CONTENT_BUDGET_BYTES,
  oversizedHistoryItem
} from './agent-session-history-page-bounds'

export type AgentReadJournalPage = {
  entries: AgentReadEntry[]
  limited: boolean
  nextBefore: string | null
  state?: AgentStatusState
  retry?: AgentReadRetry
}

export type AgentReadPageOptions = { messages?: boolean; before?: string }
type AgentReadPageRequest = AgentReadPageOptions & { limit: number }

/** `before` names no entry of the conversation as it stands now. */
export class AgentReadEntryNotFound extends Error {}

/** One bounded root-only history window, from one snapshot. Stop at its latest `/clear`
 *  divider; sparse non-entry rows spend the window too, so they cannot cause an unbounded walk. */
export async function readAgentJournalPage(
  journal: SqlAgentSessionJournal,
  request: AgentReadPageRequest & { sessionId: string },
  waiting: (itemId: string) => boolean,
  readLive: LiveTextRead,
  readActivity: (sessionId: string) => AgentSessionTurnActivity | null
): Promise<AgentReadJournalPage> {
  const page = new PageEntries(request, waiting)
  let turn: Pick<AgentReadJournalPage, 'state' | 'retry'> = {}
  if (request.before === undefined) {
    turn = await readTail(journal, request.sessionId, page, readLive, readActivity)
  } else {
    const anchor = await journal.reads.item(request.before)
    if (!anchor || !isRootAgentJournalItem(anchor)) {
      throw new AgentReadEntryNotFound()
    }
    page.startBefore(anchor)
  }
  const windows = request.messages || request.before !== undefined ? AGENT_READ_MAX_WINDOWS : 0
  for (let window = 0; window < windows && page.wantsOlder(request.messages === true); window++) {
    await readOlder(journal, request.sessionId, page, readLive)
  }
  // What a `/clear` put away stays unreadable, also when it lands during this read.
  if (request.before !== undefined && !(await inCurrentContext(journal, request.before))) {
    throw new AgentReadEntryNotFound()
  }
  return { ...page.result(), ...turn }
}

async function inCurrentContext(journal: SqlAgentSessionJournal, itemId: string): Promise<boolean> {
  const [floor, item] = [await journal.reads.contextFloor(), await journal.reads.item(itemId)]
  return (
    item !== null &&
    (isAgentSessionContextClear(item.body) || item.sequence > (floor?.sequence ?? 0))
  )
}

async function readOlder(
  journal: SqlAgentSessionJournal,
  sessionId: string,
  page: PageEntries,
  readLive: LiveTextRead
): Promise<void> {
  const { epoch, sequence } = journal.cursor()
  const { result } = await readAgentSessionHistoryFrame(
    journal,
    {
      sessionId,
      // A cursor past the newest row is refused; `take` cuts the newest window at the same place.
      ...(page.end > sequence
        ? { direction: 'tail' }
        : { direction: 'before', cursor: { epoch, sequence: page.end } }),
      limit: AGENT_SESSION_HISTORY_MAX_LIMIT
    },
    { scope: 'own-agent' }
  )
  if (!result.ok) {
    throw new AgentReadEntryNotFound()
  }
  page.take(result.page, withLiveText(journal, result.page, readLive))
}

async function readTail(
  journal: SqlAgentSessionJournal,
  sessionId: string,
  entries: PageEntries,
  readLive: LiveTextRead,
  readActivity: (sessionId: string) => AgentSessionTurnActivity | null
): Promise<Pick<AgentReadJournalPage, 'state' | 'retry'>> {
  const frame = await readAgentSessionHistoryFrame(
    journal,
    {
      sessionId,
      direction: 'tail',
      limit: AGENT_SESSION_HISTORY_MAX_LIMIT
    },
    { scope: 'own-agent', acceptedUnopened: true }
  )
  const { page } = frame.result
  entries.take(page, withLiveText(journal, page, readLive))
  const state = journalTurnState(
    page.latestTurn,
    frame.acceptedUnopened === true,
    entries.newest,
    page.items.some(
      (item) =>
        (item.body.kind === 'approval' || item.body.kind === 'question') &&
        item.body.resolution.state === 'pending'
    )
  )
  const turn = page.latestTurn?.turn
  // A retry row outlives the disconnect. Only the live line for this running turn is current.
  if (
    state === 'working' &&
    isCurrentEpoch(journal, page) &&
    !frame.acceptedUnopened &&
    turn?.state === 'running'
  ) {
    const activity = readActivity(sessionId)
    if (activity?.turnId === turn.turnId && activity.retry) {
      const { kind, attempt, maxAttempts, httpStatus, reason, retryAt } = activity.retry
      return { state, retry: { kind, attempt, maxAttempts, httpStatus, reason, retryAt } }
    }
  }
  return state ? { state } : {}
}

function isCurrentEpoch(journal: SqlAgentSessionJournal, page: AgentSessionHistoryPage): boolean {
  return (page.liveCursor ?? page.window.nextCursor).epoch === journal.cursor().epoch
}

/** Keep the snapshot's placements; only its own epoch can supply newer in-memory text.
 *  PageEntries bounds the entries it shows, so live growth skips the subscriber page's room. */
function withLiveText(
  journal: SqlAgentSessionJournal,
  page: AgentSessionHistoryPage,
  readLive: LiveTextRead
): readonly AgentJournalRenderItem[] {
  return isCurrentEpoch(journal, page)
    ? withSubscriberLiveText(
        page.items,
        (itemIds) => readLive({ appends: true, shown: true, takes: (id) => itemIds().has(id) }),
        CLIENT_HISTORY_READER.form,
        undefined,
        null
      )
    : page.items
}

type NewestEntry = { entry: AgentReadEntry; item: AgentJournalRenderItem }

/** The page as it fills, newest first, across the windows it takes to fill it. */
class PageEntries {
  /** The conversation's newest entry, also when the page leaves it out. */
  newest: NewestEntry | undefined
  /** The sequence the next older window ends before. */
  end = Number.MAX_SAFE_INTEGER
  private readonly newestFirst: AgentReadEntry[] = []
  private readonly budget: PageBudget
  private oldest: string | null = null
  private hasOlder = true
  private full = false
  private omitted = false

  constructor(
    private readonly request: AgentReadPageRequest,
    private readonly waiting: (itemId: string) => boolean
  ) {
    this.budget = new PageBudget(request.limit)
  }

  startBefore(anchor: AgentJournalRenderItem): void {
    this.oldest = anchor.itemId
    // Items of one write share a sequence, and a window holds it whole: read the anchor's again.
    this.end = anchor.sequence + 1
    this.hasOlder = !isAgentSessionContextClear(anchor.body)
  }

  /** Another window helps only a page that found none of what it may show, or too few messages. */
  wantsOlder(fill: boolean): boolean {
    return this.hasOlder && !this.full && this.newestFirst.length < (fill ? this.request.limit : 1)
  }

  take(page: AgentSessionHistoryPage, items: readonly AgentJournalRenderItem[]): void {
    this.hasOlder = page.hasOlder
    const returned = agentJournalCardReturnedItemIds(page.submissions)
    const taken = items.findIndex((item) => item.itemId === this.oldest)
    const older =
      taken === -1 ? items.filter((item) => item.sequence < this.end) : items.slice(0, taken)
    this.end = items[0]?.sequence ?? this.end
    for (const item of older.toReversed()) {
      const entry = returned.has(item.itemId) ? null : entryOf(item, this.waiting)
      if (entry) {
        this.newest ??= { entry, item }
        if (!(this.request.messages && entry.kind === 'tool')) {
          if (!this.budget.admit(entry)) {
            this.full = true
            return
          }
          this.newestFirst.push(entry)
          this.omitted ||= entry.shortened === true
        }
      }
      this.oldest = item.itemId
      if (isAgentSessionContextClear(item.body)) {
        this.hasOlder = false
        return
      }
    }
  }

  result(): Pick<AgentReadJournalPage, 'entries' | 'limited' | 'nextBefore'> {
    const more = this.full || this.hasOlder
    return {
      entries: this.newestFirst.toReversed(),
      limited: this.omitted || more,
      nextBefore: more ? this.oldest : null
    }
  }
}

/** The latest turn as this snapshot records it. `done` only for an explicitly successful turn
 *  whose own reply is the newest entry shown, so a newer prompt never inherits it; unknown
 *  otherwise (failed, interrupted, legacy, or its reply outside this page). */
function journalTurnState(
  latest: AgentSessionLatestTurn | null | undefined,
  acceptedUnopened: boolean,
  newest: NewestEntry | undefined,
  unresolvedPrompt: boolean
): AgentStatusState | undefined {
  if (unresolvedPrompt) {
    return undefined
  }
  if (acceptedUnopened || latest?.turn.state === 'running') {
    return 'working'
  }
  const reply = newest?.entry
  const scope = newest?.item.turnScope
  return latest?.turn.state === 'completed' &&
    readAgentJournalTurnOutcome(latest.turn) === 'success' &&
    reply?.kind === 'message' &&
    reply.role === 'assistant' &&
    scope?.kind === 'turn' &&
    scope.turnItemId === latest.itemId
    ? 'done'
    : undefined
}

/** The entry a history item reads as. One no page could carry reads as the history's own
 *  too-large marker, said by Orca rather than the agent. */
function entryOf(
  item: AgentJournalRenderItem,
  waiting: (itemId: string) => boolean
): AgentReadEntry | null {
  const entry: AgentReadEntry | null =
    item.body.kind === 'status' && item.body.presentation === 'history-item-too-large'
      ? {
          kind: 'message',
          role: 'system',
          text: String(item.body.text),
          ...agentReadEntryMeta(item, 'system'),
          shortened: true
        }
      : agentChatEntryOf(item, waiting)
  if (!entry) {
    return null
  }
  const shown: AgentReadEntry = {
    ...withOpenPrompt(entry, item),
    ...(entry.authorType === 'human' ? { typedInOrca: typedInOrcaByItsUser(item) } : {}),
    ...(item.shortened ? { shortened: true } : {})
  }
  if (entryBytes(shown) <= HISTORY_PAGE_CONTENT_BUDGET_BYTES) {
    return shown
  }
  const marker = oversizedHistoryItem(item).body
  return {
    kind: 'message',
    role: 'system',
    text: marker.kind === 'status' ? String(marker.text) : '',
    ...agentReadEntryMeta(item, 'system'),
    shortened: true
  }
}

/** An open prompt reads with what its card shows; a closed one stays its one line. */
function withOpenPrompt(entry: AgentReadEntry, { body }: AgentJournalRenderItem): AgentReadEntry {
  if (entry.kind !== 'approval' && entry.kind !== 'question') {
    return entry
  }
  const open = entry.pending && (body.kind === 'approval' || body.kind === 'question')
  return {
    ...entry,
    text: replaceWrappedDispatchCapabilities(entry.text).value,
    ...(open ? { prompt: agentReadOpenPrompt(body) } : {})
  }
}

/** An entry's serialized size, with its separator in the page's entries array. */
const entryBytes = (entry: AgentReadEntry) => Buffer.byteLength(JSON.stringify(entry)) + 1

/** `limit` entries within the history page's byte budget. */
class PageBudget {
  private count = 0
  private bytes = 0

  constructor(private readonly limit: number) {}

  admit(entry: AgentReadEntry): boolean {
    const size = entryBytes(entry)
    if (this.count >= this.limit || this.bytes + size > HISTORY_PAGE_CONTENT_BUDGET_BYTES) {
      return false
    }
    this.count++
    this.bytes += size
    return true
  }
}
