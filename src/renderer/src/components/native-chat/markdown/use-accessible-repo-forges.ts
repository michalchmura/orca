import { useEffect, useState } from 'react'
import {
  accessibleRepoForges,
  type AccessibleRepos
} from '../../../../../shared/native-chat/references/bare-forge-references'

const TTL_MS = 15 * 60_000
const NONE: ReadonlyMap<string, 'github' | 'gitlab'> = new Map()
let cached: { at: number; request: Promise<ReadonlyMap<string, 'github' | 'gitlab'>> } | null = null
// The last answer, so a message mounted later starts with it instead of changing once it arrives.
let latest = NONE

function readAccessibleRepoForges(): Promise<ReadonlyMap<string, 'github' | 'gitlab'>> {
  if (cached && Date.now() - cached.at < TTL_MS) {
    return cached.request
  }
  // A client without this call, such as the web one, links none.
  const read: (() => Promise<AccessibleRepos>) | undefined = window.api.gh.accessibleRepos
  const request = read ? read().then(accessibleRepoForges, () => latest) : Promise.resolve(NONE)
  void request.then((forges) => {
    latest = forges
  })
  cached = { at: Date.now(), request }
  return request
}

/** The forge of each `owner/repo` this computer's `gh` and `glab` accounts can reach, by lowercase
 *  path; empty until read, and while `enabled` is off. */
export function useAccessibleRepoForges(
  enabled: boolean
): ReadonlyMap<string, 'github' | 'gitlab'> {
  const [forges, setForges] = useState(() => latest)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let cancelled = false
    void readAccessibleRepoForges().then((next) => {
      if (!cancelled) {
        setForges(next)
      }
    })
    return () => {
      cancelled = true
    }
  }, [enabled])
  return enabled ? forges : NONE
}
