import { useEffect, useState } from 'react'
import type { KeybindingFileSnapshot } from '../../../../../shared/keybindings/types'

const NONE: readonly string[] = []

/** The show/hide bindings the OS refused, re-read after each shortcut change; null without system-wide keys. */
export function useUnregisteredSystemBindings(
  snapshot: KeybindingFileSnapshot | null
): readonly string[] | null {
  const read = window.api.keybindings.getUnregisteredSystemBindings
  const [bindings, setBindings] = useState(NONE)
  useEffect(() => {
    let disposed = false
    void read?.().then(
      (next) => {
        if (!disposed) {
          setBindings(next)
        }
      },
      () => undefined
    )
    return () => {
      disposed = true
    }
  }, [read, snapshot])
  return read ? bindings : null
}
