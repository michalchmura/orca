import { botRequestView, type BotRequestRecord } from './bot-request-view'

/** A bot request's mail payload: its view, and any store images the receiving chat claims
 *  (`send --file`), delivered as that chat's image blocks. The sender's own `--payload` is
 *  nested, so neither Orca nor the receiving bot reads its fields as Orca's. */
export function botRequestPayload(
  record: BotRequestRecord,
  messageId: string,
  from: string,
  images: readonly string[] = [],
  questionLinked = false,
  senderPayload?: string
): string {
  return JSON.stringify({
    botRequest: botRequestView(record, messageId, from, questionLinked),
    ...(images.length > 0 ? { images } : {}),
    ...(record.noReply ? { noReply: true } : {}),
    ...(senderPayload === undefined ? {} : { senderPayload: parsedOrRaw(senderPayload) })
  })
}

function parsedOrRaw(payload: string): unknown {
  try {
    return JSON.parse(payload)
  } catch {
    return payload
  }
}
