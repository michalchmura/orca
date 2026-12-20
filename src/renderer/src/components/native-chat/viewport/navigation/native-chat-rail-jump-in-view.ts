// Whether a jump's message got into view, for a caller that waits to hear it.

// A virtualized jump re-measures its rows over a few frames; a slow window gets more time, not frames.
const IN_VIEW_WAIT_MS = 2_000

/** Tells once the landed row is drawn inside the transcript's viewport; never when it doesn't get there. */
export function tellOnceInView(
  root: HTMLElement,
  landed: HTMLElement,
  find: () => HTMLElement | null,
  tell: () => void
): void {
  const giveUpAt = performance.now() + IN_VIEW_WAIT_MS
  const check = (): void => {
    const row = landed.isConnected ? landed : find()
    const view = root.getBoundingClientRect()
    const drawn = row?.getBoundingClientRect()
    if (drawn && drawn.height > 0 && drawn.bottom > view.top && drawn.top < view.bottom) {
      tell()
    } else if (performance.now() < giveUpAt && root.isConnected) {
      requestAnimationFrame(check)
    }
  }
  requestAnimationFrame(check)
}
