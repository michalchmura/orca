// `send --on <server> --to bot:<name> --file` with `--item <n>` or `--chat new`: each file is copied to the
// paired Orca's attachment store first, with the upload calls a desktop uses to paste into a server's chat;
// the mail then names the stored paths, and that Orca admits them into the item's chat or the new one.
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  sanitizeAgentSessionAttachmentName,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES,
  botNewChatAttachmentTarget
} from '#shared/agent-session/agent-session-attachments'
import { BOT_ITEM_COMMENT_FILE_MAX_COUNT } from '#shared/bots/items/bot-items'
import { isAgentInlineImagePath } from '#shared/native-chat/input/composer/agent-inline-image-types'
import { parseBotAddress } from '#shared/bot-roster'
import { uploadBufferWith } from '../../../../../native-chat/agent-session-attachments/agent-session-attachment-upload-client'
import type { OrchestrationWorkerServer } from '../../../../orchestration/federation/environment-transport'
import { BOT_NEW_CHAT } from './bot-chat-address'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { RuntimeOrchestrationPart } from '../../../../orchestration/runtime-orchestration-part'

const CALL_TIMEOUT_MS = 30_000
const MB = 1024 * 1024
const ShownItem = lazyZodSchema(() =>
  z.object({ item: z.object({ chat: z.object({ id: z.string().min(1) }) }) })
)

function refused(message: string): OrchestrationError {
  return new OrchestrationError('invalid_argument', `${message} Nothing was sent.`, {
    effectsApplied: false
  })
}

/** Refuses before any effect files that server would drop: its Orca keeps the words of mail whose files
 *  it doesn't know, and the words never go without them. */
export function requirePeerMailFilesTaken(
  server: Pick<OrchestrationWorkerServer, 'name' | 'sharedHost'> & {
    takesFiles: boolean
    takesNewChatFiles: boolean
  },
  params: { chat?: string; files?: string[] }
): void {
  if (!params.files?.length) {
    return
  }
  const newChat = params.chat === BOT_NEW_CHAT
  if (newChat && server.sharedHost) {
    throw refused(
      `${server.name} is shared with you, and a shared agent takes files only for its items (--item <n>).`
    )
  }
  if (!server.takesFiles || (newChat && !server.takesNewChatFiles)) {
    throw new OrchestrationError(
      'server_mail_unsupported',
      `Server ${server.name} runs an Orca that cannot take files ${newChat ? 'for a new chat' : 'with agent mail'}. Update Orca on ${server.name}, then send again. Nothing was sent.`,
      { effectsApplied: false, server: server.name }
    )
  }
}

/** The paired Orca's store paths for `files`, in order; undefined when there are none. */
export async function uploadPeerMailFiles(
  runtime: {
    parts: { orchestration: Pick<RuntimeOrchestrationPart, 'callOrchestrationWorkerServer'> }
  },
  server: OrchestrationWorkerServer,
  params: { to?: string; chat?: string; item?: string; files?: string[] }
): Promise<string[] | undefined> {
  const files = params.files ?? []
  if (files.length === 0) {
    return undefined
  }
  const bot = params.to ? parseBotAddress(params.to) : null
  const newChat = params.chat === BOT_NEW_CHAT && params.item === undefined
  if (bot === null || (params.item === undefined && !newChat)) {
    throw refused(
      "--file goes with --to bot:<name> and either --item <n> (that item's chat, or the Home Chat once that chat is closed) or --chat new."
    )
  }
  // The limits a local `send --item --file` has, checked before anything is uploaded.
  // The paired Orca classifies by the name it stores, so classify by that name too.
  const isImage = files.map((path) =>
    isAgentInlineImagePath(sanitizeAgentSessionAttachmentName(basename(path)))
  )
  const imageCount = isImage.filter(Boolean).length
  if (imageCount > AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT) {
    throw refused(`A message takes up to ${AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT} images.`)
  }
  if (files.length - imageCount > BOT_ITEM_COMMENT_FILE_MAX_COUNT) {
    throw refused(`A message takes up to ${BOT_ITEM_COMMENT_FILE_MAX_COUNT} files besides images.`)
  }
  const sizes = await Promise.all(
    files.map(async (path) => {
      const info = await stat(path).catch(() => null)
      if (!info?.isFile()) {
        throw refused(`${basename(path)} can't be read.`)
      }
      if (info.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
        throw refused(`${basename(path)} is over ${AGENT_SESSION_ATTACHMENT_MAX_BYTES / MB} MB.`)
      }
      return info.size
    })
  )
  const imageBytes = sizes.reduce((sum, size, index) => (isImage[index] ? sum + size : sum), 0)
  if (imageBytes > AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES) {
    throw refused(
      `These images add up to ${Math.ceil(imageBytes / MB)} MB. A message takes up to ${AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES / MB} MB.`
    )
  }
  const call = (method: string, params: unknown) =>
    runtime.parts.orchestration.callOrchestrationWorkerServer(
      server.environmentId,
      method,
      params,
      CALL_TIMEOUT_MS,
      undefined,
      {
        expectedEnvironmentPairingRevision: server.pairingRevision
      }
    )
  const target = newChat
    ? botNewChatAttachmentTarget(bot)
    : await itemChat(call, server.name, params.item)
  const stored: string[] = []
  for (const [index, path] of files.entries()) {
    const buffer = await readFile(path)
    if (buffer.byteLength !== sizes[index]) {
      throw refused(`${basename(path)} changed while it was sent.`)
    }
    const { path: storedPath } = await uploadBufferWith(call, target, basename(path), buffer)
    stored.push(storedPath)
  }
  return stored
}

/** Uploads belong to the item's chat there, which the item names. */
async function itemChat(
  call: (method: string, params: unknown) => Promise<unknown>,
  serverName: string,
  item: string | undefined
): Promise<string> {
  const shown = ShownItem.safeParse(await call('bots.items.owner.show', { item, newest: true }))
  if (!shown.success) {
    throw refused(`${serverName} didn't say which chat item ${item} is in.`)
  }
  return shown.data.item.chat.id
}
