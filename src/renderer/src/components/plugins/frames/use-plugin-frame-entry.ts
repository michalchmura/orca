import { isBackendUnavailableError } from '@/runtime/hosts/wsl/wsl-distro-running-signal'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  PluginPairedFrameState,
  PluginPairedFrameTarget
} from '../../../../../shared/plugins/frames/plugin-paired-frame'
import type { PluginFrameGuest } from '../../../../../shared/plugins/frames/plugin-frame-bridge'
import { currentPluginFrameTheme } from './plugin-panel-design-token-css'
import { pairedFrameRetryMs, usePairedFrameControl } from './use-paired-frame'
import { notePluginFrameIsolation } from '@/store/plugins/frames/plugin-frame-isolation'

export type PluginFrameEntryState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'unresponsive' }
  | {
      status: 'ready'
      html: string
      sessionToken: string | null
      revision: number
      guest?: PluginFrameGuest
      ui?: 'components'
    }

/**
 * A plugin frame's document (panel or custom editor), reread on every plugin change. Only new
 * HTML bumps the revision that remounts the frame; a suspended frame stays suspended until then.
 */
const GUEST_REMOUNT_LIMIT = 3
const GUEST_REMOUNT_WINDOW_MS = 60_000

export function usePluginFrameEntry(
  surface: 'panel' | 'editor',
  /** Null while there is no plugin to read from. */
  pluginKey: string | null,
  /** The panel or custom editor id in the plugin's manifest. */
  contributionId: string | null,
  /** The paired server whose workspace is shown: its own copy of the plugin supplies the frame. */
  server: PluginPairedFrameTarget | null = null
): {
  entry: PluginFrameEntryState
  paired: PluginPairedFrameState | null
  markUnresponsive: () => void
  remountGone: () => void
} {
  const [entry, setEntry] = useState<PluginFrameEntryState>({ status: 'loading' })
  const [paired, setPaired] = useState<PluginPairedFrameState | null>(null)
  const remountRef = useRef<() => void>(() => {})
  const loadRef = useRef<() => void>(() => {})
  const environmentId = server?.environmentId ?? null
  const workspaceId = server?.workspaceId
  const workspaceRef = useRef(workspaceId)
  // Never restarts: another host's page must not take the key of one that already loaded.
  const revisionRef = useRef(0)

  // Another workspace of the same server: its frame stays and hears of the new focus. Before the
  // effect that loads, so a switch to another server asks for the right workspace at once.
  useEffect(() => {
    if (workspaceRef.current !== workspaceId) {
      workspaceRef.current = workspaceId
      loadRef.current()
    }
  }, [workspaceId])

  useEffect(() => {
    if (!pluginKey || !contributionId) {
      return
    }
    let cancelled = false
    let currentHtml: string | null = null
    // Why: refresh events start overlapping reads; only the newest may set the entry.
    let latestRead = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    setEntry({ status: 'loading' })
    setPaired(null)
    const pluginsApi = window.api?.plugins
    if (!pluginsApi) {
      setEntry({ status: 'error' })
      return
    }
    const fail = (): void => {
      currentHtml = null
      setEntry({ status: 'error' })
    }
    const load = (): void => {
      const readId = ++latestRead
      // Main bakes this into an isolated guest's document so its first paint already matches.
      const theme = currentPluginFrameTheme()
      const from = environmentId
        ? { server: { environmentId, workspaceId: workspaceRef.current } }
        : {}
      clearTimeout(retry)
      const pending =
        surface === 'panel'
          ? pluginsApi.readPanelEntry({ pluginKey, panelId: contributionId, theme, ...from })
          : pluginsApi.readCustomEditorEntry?.({
              pluginKey,
              editorId: contributionId,
              theme,
              ...from
            })
      if (!pending) {
        fail()
        return
      }
      pending
        .then((result) => {
          if (cancelled || readId !== latestRead) {
            return
          }
          if (!result) {
            fail()
            return
          }
          setPaired(result.paired ?? null)
          const retryMs = pairedFrameRetryMs(result.paired?.problem)
          if (retryMs !== null) {
            retry = setTimeout(load, retryMs)
          }
          // The page already shown, if any, stays: it goes on once the server answers again.
          if (result.paired?.problem === 'offline') {
            return
          }
          notePluginFrameIsolation(result.guest !== undefined)
          // Why the guest URL too: it is the document a guest loads, so a new one must remount.
          const identity = `${result.guest?.url ?? ''}\0${result.html}`
          const changed = identity !== currentHtml
          if (changed) {
            currentHtml = identity
            revisionRef.current += 1
          }
          const ready: PluginFrameEntryState = {
            status: 'ready',
            html: result.html,
            sessionToken: result.sessionToken,
            revision: revisionRef.current,
            ...(result.guest ? { guest: result.guest } : {}),
            ...(result.ui === 'components' ? { ui: 'components' as const } : {})
          }
          // Why: a session rotation must not revive a frame the watchdog suspended.
          setEntry((previous) =>
            previous.status === 'unresponsive' && !changed ? previous : ready
          )
        })
        .catch((error: unknown) => {
          if (
            currentHtml !== null &&
            pluginsApi.backendOwned &&
            isBackendUnavailableError(error, true)
          ) {
            return
          }
          if (!cancelled && readId === latestRead) {
            fail()
          }
        })
    }
    load()
    loadRef.current = load
    // A guest main closed (revoked, crashed) at an unchanged URL would stay blank: re-read the
    // entry and force a new document; a few tries, then the error state.
    const goneAt: number[] = []
    remountRef.current = () => {
      const now = Date.now()
      while (goneAt.length > 0 && (goneAt[0] ?? now) <= now - GUEST_REMOUNT_WINDOW_MS) {
        goneAt.shift()
      }
      goneAt.push(now)
      if (goneAt.length > GUEST_REMOUNT_LIMIT) {
        fail()
        return
      }
      currentHtml = null
      load()
    }
    const unsubscribe = pluginsApi.onChanged ? pluginsApi.onChanged(load) : null
    return () => {
      cancelled = true
      clearTimeout(retry)
      loadRef.current = () => {}
      unsubscribe?.()
    }
  }, [surface, pluginKey, contributionId, environmentId])

  const onLost = useCallback(() => {
    setPaired((current) => (current ? { ...current, problem: 'offline' } : current))
    loadRef.current()
  }, [])
  usePairedFrameControl(paired && entry.status === 'ready' ? entry.sessionToken : null, onLost)

  const markUnresponsive = useCallback(() => setEntry({ status: 'unresponsive' }), [])
  const remountGone = useCallback(() => remountRef.current(), [])
  return { entry, paired, markUnresponsive, remountGone }
}
