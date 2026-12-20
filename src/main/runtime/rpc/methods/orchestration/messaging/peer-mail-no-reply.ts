// `send --on <server> --no-reply`: a plugin or script mails a bot on a paired server and reads no reply, so
// it needs no terminal or chat here. It says so itself: a mistyped `--from` never loses an agent its replies.
import { parseBotAddress } from '../../../../../../shared/bot-roster'
import { selfNamedSenderName } from '../../../../../../shared/orchestration/mailbox/sender-address-name'
import { isOrcaSessionId } from '../../../../../../shared/agent-session/identity/orca-session-address'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { OrcaRuntimeService } from '../../../../orca-runtime'

const NOTHING_SENT = { effectsApplied: false } as const

function refused(message: string): OrchestrationError {
  return new OrchestrationError('invalid_argument', `${message} Nothing was sent.`, NOTHING_SENT)
}

/** Elsewhere the flag would change nothing, so it is refused, never ignored. */
export function assertNoReplyGoesOn(params: { noReply?: boolean; on?: string }): void {
  if (params.noReply && params.on === undefined) {
    throw refused('--no-reply goes with --on <server>.')
  }
}

/** The name mail from a sender that reads no replies goes under. */
export function noReplySender(
  runtime: Pick<OrcaRuntimeService, 'getLiveTerminalPaneKey'>,
  params: { from?: string; to: string; type: string },
  fromAgent: boolean
): { address: string; paneKey: null } {
  const { from } = params
  if (fromAgent || (from && runtime.getLiveTerminalPaneKey(from) !== null)) {
    throw refused('Replies reach the agent you are, so send it without --no-reply.')
  }
  if (!from || isOrcaSessionId(from) || selfNamedSenderName(from) === null) {
    throw refused(
      "--no-reply needs --from <name>: the plugin's or script's own name, for the bot to see."
    )
  }
  if (parseBotAddress(params.to) === null) {
    throw refused(`--no-reply mails a bot: --to bot:<name>, not ${params.to}.`)
  }
  if (params.type !== 'handoff' && params.type !== 'status') {
    throw refused(
      `--type ${params.type} waits for an answer, so --no-reply takes --type handoff or status.`
    )
  }
  return { address: from, paneKey: null }
}

/** An Orca that doesn't know the flag would have its bot answer no one. */
export function requireNoReplyTaken(server: { name: string; takesNewChatFiles: boolean }): void {
  if (!server.takesNewChatFiles) {
    throw new OrchestrationError(
      'server_mail_unsupported',
      `Server ${server.name} runs an Orca that cannot take --no-reply mail. Update Orca on ${server.name}, then send again. Nothing was sent.`,
      { ...NOTHING_SENT, server: server.name }
    )
  }
}
