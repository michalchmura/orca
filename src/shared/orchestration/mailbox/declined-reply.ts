/** Whether a sender takes no reply: its request says so in the payload (`send --no-reply`; text inside
 *  the payload is escaped). */
export function declinesReply(payload?: string | null): boolean {
  return payload?.includes('"noReply":true') === true
}
