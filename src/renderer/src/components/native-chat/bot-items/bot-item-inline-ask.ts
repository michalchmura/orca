// Which asks a chat row can answer in place: a question in prose, or one decision with one pick, and only while the host's own
// read says that very ask waits. Every other ask is answered on its item.
import { useCallback } from 'react'
import type { BotRef } from '@/lib/bot-hosts'
import { useBotForChat, useBotGroupForWorkspace } from '@/lib/bots/workspaces/bot-workspace'
import { botHostTakes } from '@/components/bots/hosts/bot-host-capability'
import { BOTS_ITEM_COMMENT_QUESTION_ID_RUNTIME_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import {
  botItemQuestionLine,
  type BotItemQuestionShape,
  type BotItemQuickReply
} from '#shared/bots/items/bot-item-ask'
import { botItemAskContext } from '../../../../../shared/bots/bot-item-ask-context'
import { botItemHostWaitingAsk } from '#shared/bots/items/bot-item-question-answers'
import type { BotItem } from '#shared/bots/items/bot-items'
import type { NativeChatBotAskedItem } from '../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import type { NativeChatVisualOwner } from '../../../lib/agent-session/tab-identity/native-chat-visual-owner'
import { getLiveItem, getTakenAnswer, liveItemKey } from './bot-item-live-cache'

export type BotItemInlineAsk = {
  askId: string
  shape: BotItemQuestionShape
  /** Every line of the question, as plain words. */
  question: string
  context: string
  replies: readonly BotItemQuickReply[]
}

/** Whether the host's read says this row's question waits; a prose one is matched by its words. */
export function isBotItemRowAskOpen(
  item: NativeChatBotAskedItem,
  live: Pick<BotItem, 'status' | 'question' | 'waitingAsk'>
): boolean {
  const asked = live.question
  return (
    asked !== undefined &&
    asked !== null &&
    (item.questionId ? asked.eventId === item.questionId : asked.text === item.question) &&
    botItemHostWaitingAsk(live) === asked.eventId
  )
}

export function botItemInlineAsk(
  item: NativeChatBotAskedItem,
  live: Pick<BotItem, 'status' | 'question' | 'waitingAsk'> | null
): BotItemInlineAsk | null {
  const asked = live?.question
  if (
    !asked ||
    !isBotItemRowAskOpen(item, live) ||
    asked.images?.length ||
    (asked.decisions?.length ?? 0) > 1
  ) {
    return null
  }
  if (!asked.decisions?.length) {
    const [first = '', ...rest] = asked.text.trim().split('\n')
    const line = botItemQuestionLine(first)
    return {
      askId: asked.eventId,
      shape: { body: asked.text, decisions: [] },
      question: line || botItemQuestionLine(asked.text) || asked.text,
      context: line ? rest.join('\n').trim() : asked.text,
      replies: []
    }
  }
  const decision = asked.decisions[0]!
  const context = botItemAskContext(asked.text, asked.decisions)
  // Context that can't be told apart is never left out silently.
  if (decision.multi || context === null) {
    return null
  }
  return {
    askId: asked.eventId,
    shape: { body: context, decisions: asked.decisions },
    question: decision.question.split('\n').map(botItemQuestionLine).filter(Boolean).join('\n'),
    context,
    replies: decision.replies
  }
}

/** Whether the bot's host refuses an answer to an ask that no longer waits. */
export function botHostPairsAnswers(bot: BotRef): boolean {
  return botHostTakes(bot, BOTS_ITEM_COMMENT_QUESTION_ID_RUNTIME_CAPABILITY)
}

/** Where a chat's asked items live: the bot's page they open on, and the bot that owns each. */
export function useBotAskOwners(owner: NativeChatVisualOwner | null) {
  const bot = useBotForChat(owner)
  const group = useBotGroupForWorkspace(bot ? null : (owner?.worktreeId ?? null))
  const home: BotRef | null = bot ?? group
  // The note's owner, else this bot's own chat's (a group owns none).
  const itemBotOf = useCallback(
    (ownerBotId?: string): BotRef | null =>
      home && ownerBotId && ownerBotId !== bot?.id ? { hostId: home.hostId, id: ownerBotId } : bot,
    [home, bot]
  )
  return { home, itemBotOf }
}

/** Reads an ask's inline answer by its item's last live read, for height estimates. It never
 *  subscribes: a row that mounts is measured. */
export function useBotItemInlineAskReader(owner: NativeChatVisualOwner | null) {
  const { itemBotOf } = useBotAskOwners(owner)
  return useCallback(
    (item: NativeChatBotAskedItem, ownerBotId?: string): BotItemInlineAsk | null => {
      const bot = itemBotOf(ownerBotId)
      if (!bot || !botHostPairsAnswers(bot)) {
        return null
      }
      const key = liveItemKey(bot, item.uid)
      const ask = botItemInlineAsk(item, getLiveItem(key))
      return ask && getTakenAnswer(key, ask.askId) === null ? ask : null
    },
    [itemBotOf]
  )
}
