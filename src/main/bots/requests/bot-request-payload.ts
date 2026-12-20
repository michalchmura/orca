import { botRequestView, type BotRequestRecord } from './bot-request-view'

/** A bot request's mail payload: its view, and any store images the receiving chat claims
 *  (`send --file`), delivered as that chat's image blocks. */
export function botRequestPayload(
  record: BotRequestRecord,
  messageId: string,
  from: string,
  images: readonly string[] = [],
  questionLinked = false
): string {
  return JSON.stringify({
    botRequest: botRequestView(record, messageId, from, questionLinked),
    ...(images.length > 0 ? { images } : {}),
    ...(record.noReply ? { noReply: true } : {})
  })
}
