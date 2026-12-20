// `send --to bot:<name> --file` with `--item <n>` or `--chat new`: files sent with mail, admitted as an
// item's comments' are into the chat the mail goes to (the item's, Home, or the new one). Images go with the mail as the chat's image
// blocks; other files join the body as `@path`. A paired Orca's files arrive already uploaded to this store.
import { isAgentInlineImagePath } from '../../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { formatNativeChatFileReference } from '../../../../../../shared/native-chat/input/composer/agent-image-paste'
import { parseBotAddress, botOfAddress } from '../../../../../../shared/bot-roster'
import { admitBotItemCommentAttachments } from '../../../../../bots/items/bot-item-comment-attachments'
import { BotItemError } from '../../../../../bots/items/bot-item-error'
import { botHomeMailSession } from '../../../../../bots/chats/bot-mail-chat'
import {
  getAgentSessionAttachmentClaimer,
  getAgentSessionAttachmentReleaser,
  getAgentSessionAttachmentStore
} from '../../../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { botChatTakingMail } from '../../bots-chats'

type ItemMail = {
  to: string
  params: { item?: string; body?: string; files?: string[] }
  attachments?: readonly string[]
  images?: readonly string[]
}

type AdmittedFiles = {
  /** With `--chat new`: claims the files for the chat, once it is made and before its mail is stored. */
  claimFiles?: (sessionId: string) => Promise<void>
  /** Gives back what this send claimed, for mail that was never stored. */
  releaseFiles?: () => Promise<void>
}

/** `chat` is the item's chat `routeBotMail` chose, or undefined for Home; the files are claimed for
 *  that same chat, so they never land in one chat while the mail goes to another. `newChat`: there is
 *  no chat yet, so the files are checked and stored now and `claimFiles` claims them for it. */
export async function withItemMailFiles<T extends ItemMail>(
  runtime: OrcaRuntimeService,
  mail: T,
  chat: string | undefined,
  newChat: boolean
): Promise<T & AdmittedFiles> {
  const local = mail.params.files ?? []
  const uploaded = mail.attachments ?? []
  if (local.length === 0 && uploaded.length === 0) {
    return mail
  }
  const name = parseBotAddress(mail.to)
  const bot = name === null ? undefined : botOfAddress(runtime.bots.list(), name)
  if ((mail.params.item === undefined && !newChat) || !bot) {
    throw new OrchestrationError(
      'invalid_argument',
      "--file goes with --to bot:<name> and either --item <n> (that item's chat, or the Home Chat once that chat is closed) or --chat new. Nothing was sent."
    )
  }
  await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
  const others = uploaded.filter((path) => !isAgentInlineImagePath(path))
  const body = [mail.params.body?.trimEnd(), others.map(formatNativeChatFileReference).join('\n')]
    .filter(Boolean)
    .join('\n\n')
  const taken: { sessionId: string; uploadIds: readonly string[] }[] = []
  const claim = getAgentSessionAttachmentClaimer()
  try {
    const { text, images, claimFor } = await admitBotItemCommentAttachments(
      {
        store: getAgentSessionAttachmentStore(),
        local: local.length > 0,
        claim:
          claim &&
          (async (sessionId, claimed) => {
            const uploadIds = await claim(sessionId, claimed)
            taken.push({ sessionId, uploadIds: uploadIds ?? [] })
          }),
        // The item's chat closing after it was chosen refuses the mail, which can no longer reach it.
        chat: newChat
          ? 'later'
          : async () =>
              chat === undefined
                ? { sessionId: await botHomeMailSession(runtime, bot), title: null }
                : botChatTakingMail(runtime, bot, chat)
      },
      body,
      uploaded.filter(isAgentInlineImagePath),
      local
    )
    return {
      ...mail,
      params: { ...mail.params, body: text },
      images: images.map(({ path }) => path),
      ...(claimFor
        ? { claimFiles: (sessionId: string) => claimFor(sessionId).catch(refuseUnsent) }
        : {}),
      releaseFiles: () => releaseTaken(taken)
    }
  } catch (error) {
    return refuseUnsent(error)
  }
}

function refuseUnsent(error: unknown): never {
  if (error instanceof BotItemError) {
    throw new OrchestrationError('invalid_argument', `${error.message} Nothing was sent.`)
  }
  throw error
}

/** The send's own refusal is what its sender reads, so a claim that can't be given back is only logged. */
async function releaseTaken(
  taken: readonly { sessionId: string; uploadIds: readonly string[] }[]
): Promise<void> {
  const release = getAgentSessionAttachmentReleaser()
  for (const { sessionId, uploadIds } of taken) {
    if (release && uploadIds.length > 0) {
      await release(sessionId, uploadIds).catch((error: unknown) =>
        console.warn('[bots] could not release the files of mail that was not sent', error)
      )
    }
  }
}

/** The mail's body with its images named as `@path` too, for mail that carries no image blocks. */
export function itemMailFilesBody(mail: Pick<ItemMail, 'params' | 'images'>): string {
  const images = (mail.images ?? []).map(formatNativeChatFileReference).join('\n')
  return [mail.params.body?.trimEnd(), images].filter(Boolean).join('\n\n')
}
