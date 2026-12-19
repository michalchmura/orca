// An item's read for its chat rows, which also settles the sent answers it shows the host has.
import type { BotRef } from '@/lib/bot-hosts'
import { isBotItemViewOpen } from '@/components/bots/items/use-bot-item-view'
import { showBotItem } from '@/components/bots/items/list/use-bot-items'
import { botItemEventId, type BotItem, type BotItemEvent } from '#shared/bots/items/bot-items'
import {
  oldestUnmatchedBotItemPendingAfter,
  reconcileBotItemPendingComments
} from '#shared/bots/items/bot-item-pending-comments'

/** `key`: the item's pending comments. `after`: the newest event already read; a row needs the item,
 *  not its Activity, so later pages are read only to find a sent answer on. */
export async function readItemForRows(
  bot: BotRef,
  uid: string,
  key: string,
  after: string | undefined
): Promise<{ item: BotItem; events: BotItemEvent[] }> {
  const sentAfter = oldestUnmatchedBotItemPendingAfter(key)
  // With nothing read yet, the newest page may be past a sent answer: start where it was sent.
  let cursor = after ?? (sentAfter ? botItemEventId(sentAfter) : undefined)
  const read: BotItemEvent[] = []
  for (;;) {
    const page = await showBotItem(bot, uid, cursor ? { after: cursor } : { newest: true })
    const { item, events, nextCursor } = page
    read.push(...events)
    reconcileBotItemPendingComments(key, events, item.lastEventId, isBotItemViewOpen(bot, uid))
    if (!cursor || !nextCursor || oldestUnmatchedBotItemPendingAfter(key) === null) {
      return { item, events: read }
    }
    cursor = nextCursor
  }
}
