import {
  AGENT_CONVERSATION_REFUSAL_CODES as CODES,
  AGENT_READ_DEFAULT_LIMIT,
  AGENT_READ_MAX_WINDOWS,
  type AgentReadEntry,
  type AgentReadResult
} from '../../../shared/agent-conversations/agent-conversation-contracts'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import type { AgentStatusState } from '../../../shared/agent-status/contracts/agent-status-types'
import { isCodexScriptItemId } from '#shared/native-chat/tools/native-chat-codex-script-rows'
import type { NativeChatTurnEvidence } from '../../native-chat/transcript-decoding/transcript-turn-evidence'
import { AgentReadEntryNotFound } from '../../native-chat/agent-session-wire/publication/history/agent-read-journal-page'
import { isZstdTranscriptPath } from '../../native-chat/transcript-streaming/transcript-zstd-decompression'
import type { RpcContext } from '../rpc/core'
import {
  requireInstalledStructuredHost,
  requireStructuredAgentAudience
} from '../rpc/methods/structured-sessions/creation/structured-agent-session-gate'
import { resolveLineageRunningSession } from '../orchestration/addressing/session-lineage/structured-session-lineage'
import {
  canReadWorkerTranscript,
  readWorkerTranscript,
  type WorkerTranscriptReadResult
} from '../orchestration/workers/transcripts/worker-transcript-read'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import type { TerminalAgentTranscriptSource } from '../../agent-hooks/server/rows/terminal-agent-directory'
import { sameProviderKey } from '../../agent-hooks/identity/agent-provider-key'
import { tuiAgentDisplayName } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import { needsWslHostTranslation } from '../../native-chat/transcript-discovery/host-readable-transcript-path'
import {
  isReverseLookupUnavailable,
  type ReverseLookupUnavailable
} from '../../agent-hooks/identity/agent-identity-worker-protocol'
import type { ResolvedAgentConversation } from './agent-conversation-address'
import { AgentConversationRefusal } from './agent-conversation-refusal'

type ReadRequest = { limit?: number; messages?: boolean; before?: string }
type PageRequest = ReadRequest & { limit: number }

/** One page of what an agent said, by its conversation, never by a pane: a chat's own history,
 *  or a terminal agent's transcript. Reading needs no running agent and never starts one.
 *
 *  Trust boundary: a terminal agent's transcript is the file its own hooks reported for that
 *  conversation. It is read only through that provider's transcript decoder, which yields the
 *  provider's messages and nothing else; there is no raw-file fallback. Callers need the same
 *  workspace permission `orchestration worker-read` uses for the same reader. */
export async function readAgentConversation(
  ctx: RpcContext,
  resolved: ResolvedAgentConversation,
  request: ReadRequest
): Promise<AgentReadResult> {
  const page = { ...request, limit: request.limit ?? AGENT_READ_DEFAULT_LIMIT }
  return resolved.kind === 'chat'
    ? readChat(ctx, resolved, page)
    : readTerminalTranscript(ctx, resolved.orcaSessionId, page)
}

function messageNotFound(orcaSessionId: string): AgentConversationRefusal {
  return new AgentConversationRefusal(
    CODES.messageNotFound,
    `Agent ${orcaSessionId}'s conversation no longer has that entry. Read it again without --before.`
  )
}

async function readChat(
  ctx: RpcContext,
  resolved: Extract<ResolvedAgentConversation, { kind: 'chat' }>,
  { limit, messages, before }: PageRequest
): Promise<AgentReadResult> {
  const { record, store, orcaSessionId } = resolved
  requireStructuredAgentAudience(ctx, record.provider)
  // The session that continues the conversation now: a /clear root reads its current chat.
  const running = resolveLineageRunningSession(store, record.sessionId)
  if (running.kind === 'other-host') {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Agent ${orcaSessionId} runs on another host. Read it there, or add \`--environment <host>\`.`
    )
  }
  if (running.kind === 'unverifiable') {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Orca can't verify agent ${orcaSessionId}'s current conversation after /clear. Open the agent in Orca and try reading it again.`
    )
  }
  const sessionId = running.sessionId
  const host = await requireInstalledStructuredHost(ctx, sessionId)
  const page = await host.reads
    .agentReadPage(sessionId, limit, { messages, before })
    .catch((error: unknown) => {
      throw error instanceof AgentReadEntryNotFound ? messageNotFound(orcaSessionId) : error
    })
  return {
    orcaSessionId,
    kind: 'chat',
    agent: record.provider,
    source: 'chat',
    entries: page.entries,
    limited: page.limited,
    ...(page.retry ? { retry: page.retry } : {}),
    nextBefore: page.nextBefore,
    ...(page.state ? { state: page.state } : {})
  }
}

async function readTerminalTranscript(
  ctx: RpcContext,
  orcaSessionId: string,
  request: PageRequest
): Promise<AgentReadResult> {
  const locate = (
    known?: TerminalAgentTranscriptSource
  ): Promise<TerminalAgentTranscriptSource | ReverseLookupUnavailable | null | undefined> =>
    agentHookServer.terminalAgentTranscriptSource(
      orcaSessionId,
      () => ctx.runtime.parts.sessions.readLocalSleepingAgentSessions(),
      known
    )
  const source = await locate()
  if (source === undefined) {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Orca can't look up where agent ${orcaSessionId}'s transcript is right now. Try again in a moment.`
    )
  }
  if (isReverseLookupUnavailable(source)) {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Orca can't look up agent ${orcaSessionId}'s saved transcript with this identity file in the current version. Open it with the newer Orca version that wrote the file, or read an agent that's open now from \`orca agent list\`.`
    )
  }
  if (source === null || !canReadWorkerTranscript(source.key.agent)) {
    throw new AgentConversationRefusal(
      CODES.noTranscript,
      source === null
        ? `Orca has no transcript location for agent ${orcaSessionId} right now.`
        : `Orca can't read ${source.key.agent} transcripts, so agent ${orcaSessionId} has nothing to read here.`
    )
  }
  const { key, providerSession } = source
  if (
    !key.wslDistro &&
    providerSession.transcriptPath &&
    needsWslHostTranslation(providerSession.transcriptPath)
  ) {
    // A saved guest path with no distro names no file this host can open.
    throw new AgentConversationRefusal(
      CODES.noTranscript,
      `Orca can't read ${tuiAgentDisplayName(key.agent) ?? key.agent} agent ${orcaSessionId}'s transcript because its saved location doesn't identify which WSL distro holds it. Run \`orca agent show ${orcaSessionId}\` to find any open terminal for this agent and view it there.`
    )
  }
  const transcript = await readTranscriptPage(
    {
      agent: key.agent,
      sessionId: providerSession.id,
      transcriptPath: providerSession.transcriptPath,
      // The key's own distro keeps a WSL agent's guest path on that guest.
      ...(key.wslDistro ? { wslDistro: key.wslDistro } : {})
    },
    request
  )
  if (!transcript) {
    throw messageNotFound(orcaSessionId)
  }
  if (!transcript.ok) {
    throw new AgentConversationRefusal(
      CODES.noTranscript,
      `Orca couldn't read agent ${orcaSessionId}'s transcript (${transcript.reason.replaceAll('_', ' ')}).`
    )
  }
  // What vouched for the file may have ended, or the conversation moved to another file, meanwhile.
  const after = await locate(source)
  if (
    isReverseLookupUnavailable(after) ||
    !after ||
    !sameProviderKey(after.key, key) ||
    after.providerSession.id !== providerSession.id ||
    after.providerSession.transcriptPath !== providerSession.transcriptPath
  ) {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Agent ${orcaSessionId}'s transcript changed while Orca was reading it. Read it again.`
    )
  }
  const { entries, state } = transcript
  return {
    orcaSessionId,
    kind: 'terminal',
    agent: key.agent,
    source: 'transcript',
    entries,
    limited: transcript.limited,
    nextBefore: transcript.nextBefore,
    ...(state ? { state } : {})
  }
}

/** A message and where its record starts, so paging back never scans for it. */
const transcriptPosition = (messageId: string, offset: number): string => `${messageId}@${offset}`

type TranscriptPage = Pick<AgentReadResult, 'entries' | 'state' | 'limited'> & {
  ok: true
  nextBefore: string | null
}

/** Null when `before` names no record of this transcript. */
async function readTranscriptPage(
  source: Parameters<typeof readWorkerTranscript>[0],
  { limit, messages, before }: PageRequest
): Promise<TranscriptPage | Extract<WorkerTranscriptReadResult, { ok: false }> | null> {
  let beforeOffset: number | undefined
  if (before !== undefined) {
    const [, messageId, offset] = /^(.+)@(\d{1,15})$/s.exec(before) ?? []
    beforeOffset = Number(offset)
    const named = offset
      ? await readWorkerTranscript({ ...source, offset: beforeOffset, limit: 1 })
      : null
    if (!named?.ok || named.messages[0]?.id !== messageId) {
      return null
    }
  }
  const page: TranscriptPage = { ok: true, entries: [], limited: false, nextBefore: null }
  for (let window = 0; window < AGENT_READ_MAX_WINDOWS; window++) {
    const read = await readWorkerTranscript({
      ...source,
      beforeOffset,
      limit: limit - page.entries.length
    })
    if (!read.ok) {
      return read
    }
    const entries = transcriptEntries(read.messages).map(notTypedInOrca)
    if (window === 0 && before === undefined) {
      page.state = transcriptTurnState(read.turn, read.messages)
    }
    page.entries.unshift(...(messages ? entries.flatMap(withoutTools) : entries))
    page.limited = page.limited || read.limited
    // A compressed transcript has no record starts to check an ID against, so it reads one page.
    const pages = read.hasOlder && !isZstdTranscriptPath(read.filePath)
    page.nextBefore =
      pages && read.oldest ? transcriptPosition(read.oldest.id, read.oldest.offset) : null
    beforeOffset = read.oldest?.offset
    // Only leaving tool calls out, or an older page of nothing but them, reads on.
    const enough = messages ? limit : before === undefined ? 0 : 1
    if (page.nextBefore === null || page.entries.length >= enough) {
      return page
    }
  }
  return page
}

/** Terminals record no sender, and mail is typed into them like a person's words. */
const notTypedInOrca = (entry: AgentReadEntry): AgentReadEntry =>
  entry.authorType === 'human' ? { ...entry, typedInOrca: false } : entry

function withoutTools(entry: AgentReadEntry): AgentReadEntry[] {
  if (entry.kind !== 'message' || !entry.tools) {
    return [entry]
  }
  const { tools: _tools, ...message } = entry
  return message.text ? [message] : []
}

/** The newest turn marker in the bytes read: a prompt with no end after it is `working`; `done`
 *  needs an explicit end whose reply is the newest entry here. Anything else is unknown. */
function transcriptTurnState(
  turn: NativeChatTurnEvidence | undefined,
  messages: readonly NativeChatMessage[]
): AgentStatusState | undefined {
  if (turn?.state === 'working') {
    return 'working'
  }
  // A background command that ends after the reply does not reopen the turn.
  const newest = messages.findLastIndex(
    (message) =>
      transcriptEntries([message]).length > 0 &&
      !(isCodexScriptItemId(message.id) && message.blocks.some(({ type }) => type === 'tool-call'))
  )
  const [reply] = transcriptEntries(messages.slice(newest, newest + 1))
  return turn?.state === 'completed' &&
    turn.replyIndex === newest &&
    reply?.kind === 'message' &&
    reply.role === 'assistant' &&
    reply.text.trim().length > 0
    ? 'done'
    : undefined
}

/** One entry per transcript message, its tool calls folded in, so `limit` messages are at most
 *  `limit` entries. */
export function transcriptEntries(messages: readonly NativeChatMessage[]): AgentReadEntry[] {
  const entries: AgentReadEntry[] = []
  for (const message of messages) {
    if (message.role === 'reasoning' || message.role === 'tool') {
      continue
    }
    const text = message.blocks
      .map((block) => (block.type === 'text' ? block.text : ''))
      .filter((part) => part.length > 0)
      .join('\n')
      .trim()
    const tools = message.blocks.flatMap((block) =>
      block.type === 'tool-call'
        ? [{ name: block.name, ...(block.state ? { state: block.state } : {}) }]
        : []
    )
    if (text.length > 0 || tools.length > 0) {
      entries.push({
        kind: 'message',
        role: message.role,
        text,
        ...(message.id.length > 0 ? { id: message.id } : {}),
        ...(typeof message.timestamp === 'number' && Number.isFinite(message.timestamp)
          ? { createdAt: message.timestamp }
          : {}),
        authorType:
          message.role === 'assistant' ? 'bot' : message.role === 'system' ? 'system' : 'human',
        ...(tools.length > 0 ? { tools } : {})
      })
    }
  }
  return entries
}
