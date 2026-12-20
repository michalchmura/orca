/** What is open inside the views on screen, by `<activeView>:<name>`: ids or short state; null is a view's root. */
export type ViewPlaces = Readonly<Record<string, string | null>>

type ShownView = { place: string | null | undefined; show: (place: string | null) => void }

/** How long a place waits for its view to mount, e.g. a page that still loads its code. */
const PENDING_MS = 10_000

const shownViews = new Map<string, ShownView>()
const listeners = new Set<() => void>()
let pending: { places: Map<string, string | null>; until: number } | null = null

function announce(): void {
  listeners.forEach((listener) => listener())
}

export function subscribeViewPlaces(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function registerViewPlace(slot: string, show: ShownView['show']): () => void {
  const view: ShownView = { place: undefined, show }
  shownViews.set(slot, view)
  return () => {
    if (shownViews.get(slot) === view) {
      shownViews.delete(slot)
      announce()
    }
  }
}

export function publishViewPlace(slot: string, place: string | null): void {
  const view = shownViews.get(slot)
  if (view && view.place !== place) {
    view.place = place
    announce()
  }
}

/** The places of one view; a slot is missing while its part of the view is not mounted. */
export function readViewPlaces(activeView: string): ViewPlaces {
  const places: Record<string, string | null> = {}
  for (const [slot, { place }] of shownViews) {
    if (place !== undefined && slot.startsWith(`${activeView}:`)) {
      places[slot] = place
    }
  }
  return places
}

/** Back/Forward: shows each place now, or when its view mounts. */
export function showViewPlaces(places: ViewPlaces): void {
  pending = { places: new Map(), until: Date.now() + PENDING_MS }
  for (const [slot, place] of Object.entries(places)) {
    const view = shownViews.get(slot)
    if (!view) {
      pending.places.set(slot, place)
    } else if (view.place !== place) {
      view.show(place)
    }
  }
}

/** The place Back/Forward left for a view that just mounted; undefined when there is none. */
export function takePendingViewPlace(slot: string): string | null | undefined {
  const place = pending && Date.now() < pending.until ? pending.places.get(slot) : undefined
  pending?.places.delete(slot)
  return place
}

/** Slots only one side knows are ignored: that part of the view was not mounted yet. */
export function sameViewPlaces(a: ViewPlaces, b: ViewPlaces): boolean {
  return Object.keys(a).every((slot) => !Object.hasOwn(b, slot) || a[slot] === b[slot])
}
