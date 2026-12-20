// The comment a link asked an item to show, until that item's view has shown it.
import { useSyncExternalStore } from 'react'

type LinkedComment = { uid: string; eventId: string }

let linked: LinkedComment | null = null
const listeners = new Set<() => void>()

function setLinked(next: LinkedComment | null): void {
  linked = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Asks the item's next view, or the one already open, to show a comment. */
export function linkBotItemComment(uid: string, eventId: string): void {
  setLinked({ uid, eventId })
}

export function consumeLinkedBotItemComment(): void {
  setLinked(null)
}

export function useLinkedBotItemComment(uid: string | undefined): string | null {
  const pending = useSyncExternalStore(subscribe, () => linked)
  return pending && pending.uid === uid ? pending.eventId : null
}
