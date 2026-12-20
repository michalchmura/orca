import { useEffect, useLayoutEffect } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import {
  publishViewPlace,
  registerViewPlace,
  takePendingViewPlace
} from '@/store/navigation/view-places'
import { useAppStoreKey } from '@/store/use-app-store-keys'

/**
 * Makes what is open in a view a Back/Forward step. `place` is an id or short state, null for the
 * view's root; `show` opens one. `name` null keeps the view out of history while it is hidden.
 */
export function useViewPlace(
  name: string | null,
  place: string | null,
  show: (place: string | null) => void
): string | null {
  const activeView = useAppStoreKey('activeView')
  const slot = name === null ? null : `${activeView}:${name}`
  const latestShow = useLatestHandler(show)
  useLayoutEffect(
    () => (slot ? registerViewPlace(slot, latestShow) : undefined),
    [latestShow, slot]
  )
  useEffect(() => {
    if (slot) {
      publishViewPlace(slot, place)
    }
  }, [place, slot])
  useEffect(() => {
    const wanted = slot ? takePendingViewPlace(slot) : undefined
    if (wanted !== undefined) {
      latestShow(wanted)
    }
  }, [latestShow, slot])
  return slot
}
