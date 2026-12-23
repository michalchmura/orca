// The line a bot's chat shows when it goes on with another account or agent.
import { randomUUID } from 'node:crypto'
import {
  automaticSwitchMovedToSentence,
  automaticSwitchNoteClientMessageId
} from '../../shared/agent-session/journal/automatic-switch-note'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../shared/agent-session/journal/agent-session-turn-notice'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { writeStructuredAgentSessionOrcaNote } from '../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { automaticAccountSwitchOnwardMovedText } from '../providers/accounts/automatic-switch-reason'

/** A chat being created has no conversation to write into yet. */
const RETRY_MS = [0, 1_000, 5_000, 15_000]

export function noteBotAccountMove(sessionId: string, move: { from?: string; to: string }): void {
  const text = move.from
    ? automaticAccountSwitchOnwardMovedText(move.from, move.to)
    : automaticSwitchMovedToSentence(move.to)
  noteBotChat(sessionId, automaticSwitchNoteClientMessageId(`bot-account:${randomUUID()}`), text)
}

/** Never awaited: a launch that waited for its own chat's journal could wait for itself. */
export function noteBotChat(sessionId: string, id: string, text: string): void {
  const write = (attempt: number): void => {
    setTimeout(() => {
      const host = getStructuredAgentSessionHost()
      const written = host
        ? writeStructuredAgentSessionOrcaNote(host, sessionId, id, {
            kind: 'status',
            text,
            tone: 'notice',
            presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION
          })
        : Promise.reject(new Error('no chat host'))
      written.catch((error: unknown) => {
        if (attempt + 1 < RETRY_MS.length) {
          write(attempt + 1)
        } else {
          console.warn('[bots] a notice could not be written', sessionId, error)
        }
      })
    }, RETRY_MS[attempt]).unref()
  }
  write(0)
}
