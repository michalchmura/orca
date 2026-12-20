// An item's comment box draft, kept in chat's draft store so it outlives the box.
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import {
  clearNativeChatComposerDraftIfUnchanged,
  readNativeChatComposerDraft,
  subscribeToNativeChatComposerDraft
} from '../../native-chat/drafts/native-chat-composer-draft-store'
import {
  readNativeChatDraftCache,
  writeNativeChatDraftCache
} from '../../native-chat/drafts/native-chat-draft-views'
import {
  createBotItemReplyTargetHook,
  putBackBotItemReplyTarget,
  type BotItemReplyTargetStore
} from '../../../../../shared/bots/items/bot-item-reply-target'

export function botItemCommentDraftScope(bot: BotRef, uid: string): string {
  return `bot-item-comment:${botRefKey(bot)}:${uid}`
}

/** An answer typed on the ask's chat row: one draft per ask, so it never moves to another question.
 *  A question in prose has no id in its note, so its words name it. */
export function botItemAskDraftScope(
  bot: BotRef,
  { uid, questionId, question }: { uid: string; questionId?: string; question: string }
): string {
  const ask = questionId ?? `${question.length}:${question.slice(0, 200)}`
  return `${botItemCommentDraftScope(bot, uid)}:${ask}`
}

export function hasBotItemAskDraft(scope: string): boolean {
  const draft = readNativeChatComposerDraft(scope)
  return draft.text.trim() !== '' || draft.images.length > 0
}

type AskDraft = ReturnType<typeof readNativeChatComposerDraft>

// An ask's draft as sent. It stays in its box until the host has it, so no failed send loses it.
const sentAskDrafts = new Map<string, AskDraft>()

export function markBotItemAskDraftSent(scope: string): void {
  sentAskDrafts.set(scope, readNativeChatComposerDraft(scope))
}

export function unmarkBotItemAskDraftSent(scope: string): void {
  sentAskDrafts.delete(scope)
}

/** Whether the ask's last send was its draft, not an option. */
export function wasBotItemAskDraftSent(scope: string): boolean {
  return sentAskDrafts.has(scope)
}

export function isBotItemAskDraftAsSent(scope: string): boolean {
  return sentAskDrafts.get(scope) === readNativeChatComposerDraft(scope)
}

export function clearDeliveredBotItemAskDraft(scope: string): void {
  const sent = sentAskDrafts.get(scope)
  if (sent) {
    sentAskDrafts.delete(scope)
    clearNativeChatComposerDraftIfUnchanged(scope, sent)
  }
}

/** What each box's draft replies to, in the same draft store beside it, so a restart keeps both. */
export const botItemReplyTargetDrafts: BotItemReplyTargetStore = {
  read: readNativeChatDraftCache,
  write: (key, value) => writeNativeChatDraftCache(key, value),
  subscribe: subscribeToNativeChatComposerDraft
}

export const useBotItemReplyTarget = createBotItemReplyTargetHook(
  { useCallback, useLayoutEffect, useRef, useSyncExternalStore },
  botItemReplyTargetDrafts
)

/** Words or an attachment alike start a comment draft. */
export function useBotItemCommentDraftEmpty(boxScope: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => subscribeToNativeChatComposerDraft(boxScope, listener),
    [boxScope]
  )
  return useSyncExternalStore(subscribe, () => {
    const box = readNativeChatComposerDraft(boxScope)
    return box.text.trim() === '' && box.images.length === 0
  })
}

/** Puts a dropped comment's words back in the box, unless the owner has typed or attached since. */
export function returnBotItemCommentDraft(bot: BotRef, uid: string, text: string): void {
  const scope = botItemCommentDraftScope(bot, uid)
  const draft = readNativeChatComposerDraft(scope)
  if (text.trim() && !draft.text.trim() && draft.images.length === 0) {
    putBackBotItemReplyTarget(botItemReplyTargetDrafts, scope)
    writeNativeChatDraftCache(scope, text)
  }
}
