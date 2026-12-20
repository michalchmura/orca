import { useEffect, useReducer, useSyncExternalStore } from 'react'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'
import type { PeekLookup } from '../previews/NativeChatGitHubLinkPeek'
import { loadBackgroundReference } from './native-chat-reference-load'

const MINUTE = 60_000
// With many references in view each waits longer, so all of them together ask about ten times a minute.
const SPACING_MS = 6_000
// Past this without an answer, a state that can still change is no longer claimed.
const UNCONFIRMED_AFTER_MS = 10 * MINUTE
const CLOSED_REFRESH_MS = 10 * MINUTE

let watched = 0

const subscribeNothing = (): (() => void) => () => {}

function subscribeVisibility(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

function refreshDelay(lookup: PeekLookup, now: number): number {
  const interval =
    lookup.read()?.state === 'closed' ? CLOSED_REFRESH_MS : Math.max(MINUTE, watched * SPACING_MS)
  const readAt = lookup.readAt()
  // After a failure, or when due at once, still wait: the failed lookup keeps its own longer pause.
  const wait = readAt ? readAt + interval - now : interval
  return (wait > 0 ? wait : interval) + 250
}

/** Whether a state read at `readAt` may still be shown as current. Merged is final. */
export function isForgeStateConfirmed(
  state: GitHubWorkItem['state'],
  readAt: number,
  now: number
): boolean {
  return (
    state === 'merged' ||
    now - readAt < UNCONFIRMED_AFTER_MS + (state === 'closed' ? CLOSED_REFRESH_MS : 0)
  )
}

/** Reads `lookup` now and again on its schedule until it is merged; returns the stop. */
function watchForgeItem(lookup: PeekLookup, onRead: () => void): () => void {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const read = async (): Promise<void> => {
    await loadBackgroundReference(lookup.key, lookup.load, controller.signal)
    if (controller.signal.aborted) {
      return
    }
    onRead()
    if (lookup.read()?.state !== 'merged') {
      timer = setTimeout(() => void read(), refreshDelay(lookup, Date.now()))
    }
  }
  watched += 1
  onRead()
  void read()
  return () => {
    watched -= 1
    clearTimeout(timer)
    controller.abort()
  }
}

/** A link's item, read again while it is in view in a visible window until it is merged. */
export function useLiveForgeItem(
  lookup: PeekLookup | null,
  isInView: boolean
): { item: GitHubWorkItem | null; isStateConfirmed: boolean } {
  const item = useSyncExternalStore(
    lookup?.subscribe ?? subscribeNothing,
    () => lookup?.read() ?? null
  )
  const isWindowVisible = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === 'visible'
  )
  const [now, readClock] = useReducer(
    () => Date.now(),
    undefined,
    () => Date.now()
  )
  const isWatching = isInView && isWindowVisible
  useEffect(
    () => (lookup && isWatching ? watchForgeItem(lookup, readClock) : undefined),
    [lookup, isWatching]
  )
  return {
    item,
    isStateConfirmed:
      item !== null && lookup !== null && isForgeStateConfirmed(item.state, lookup.readAt(), now)
  }
}
