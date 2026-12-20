import { useEffect } from 'react'
import type { z } from 'zod'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  pluginPairedFrameControlSchema,
  type PluginPairedFrameProblem,
  type PluginPairedFrameTarget
} from '../../../../../shared/plugins/frames/plugin-paired-frame'
import { physicalWorkspaceOf } from '../../../../../shared/workspace/identity/person-workspace-key'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { useAppStore } from '@/store/index'
import { useShallow } from '@/store/shallow'
import type { AppState } from '@/store/types'

const OFFLINE_RETRY_MS = 3_000
/** A server gains the plugin or a newer Orca rarely, and says nothing here when it does. */
const REFUSED_RETRY_MS = 30_000
const TAB_ARRIVAL_ATTEMPTS = 20
const TAB_ARRIVAL_POLL_MS = 250
/** How a chat is named where a terminal id is expected. */
const CHAT_HANDLE_PREFIX = 'structured-agent-session-'

export function pairedFrameRetryMs(problem: PluginPairedFrameProblem | undefined): number | null {
  return problem === undefined ? null : problem === 'offline' ? OFFLINE_RETRY_MS : REFUSED_RETRY_MS
}

function pairedTargetOf(
  state: AppState,
  worktreeId: string | null
): PluginPairedFrameTarget | null {
  if (!worktreeId || state.runtimeEnvironments?.length === 0) {
    return null
  }
  const host = parseExecutionHostId(getResolvedExecutionHostIdForWorktree(state, worktreeId))
  return host?.kind === 'runtime'
    ? { environmentId: host.environmentId, workspaceId: physicalWorkspaceOf(worktreeId) }
    : null
}

/** The paired server a workspace (or a bot's Home) is on, and its id there; null for this
 *  computer's and for plain SSH ones. */
export function usePairedFrameTarget(worktreeId: string | null): PluginPairedFrameTarget | null {
  return useAppStore(useShallow((state) => pairedTargetOf(state, worktreeId)))
}

export function useFocusedPairedFrameTarget(): PluginPairedFrameTarget | null {
  return useAppStore(useShallow((state) => pairedTargetOf(state, state.activeWorktreeId)))
}

export function pairedServerOf(state: AppState, worktreeId: string | null): string | null {
  return pairedTargetOf(state, worktreeId)?.environmentId ?? null
}

type Control = z.infer<typeof pluginPairedFrameControlSchema>

const focusedTarget = (): PluginPairedFrameTarget | null =>
  pairedTargetOf(useAppStore.getState(), useAppStore.getState().activeWorktreeId)

/** Opens a server's file, only in the workspace of that server the person is looking at. */
async function openServerFile(file: Extract<Control, { kind: 'paired-open-file' }>): Promise<void> {
  const { environmentId, worktreeId, relativePath } = file
  const { openWorkspaceFile } = await import('../view/plugin-view-host-actions')
  const shown = focusedTarget()
  if (shown?.environmentId === environmentId && shown.workspaceId === worktreeId) {
    await openWorkspaceFile({
      kind: 'open-file',
      requestId: 'paired-frame',
      worktreeId,
      relativePath,
      // The person is looking at this server's workspace, so its host runs.
      wslHosts: [{ environmentId, running: true }]
    })
  }
}

/** Shows a server's terminal, or its chat in the workspace shown. A tab just started there takes a
 *  moment to reach this window. */
async function focusServerTerminal(environmentId: string, terminalId: string): Promise<void> {
  const [{ focusRendererTerminalHandle }, { activateStructuredAgentSessionById }] =
    await Promise.all([
      import('@/lib/terminal/handles/focus-terminal-handle'),
      import('@/lib/agent-session/structured-agent-session-tab-activation')
    ])
  for (let attempt = 0; attempt < TAB_ARRIVAL_ATTEMPTS; attempt += 1) {
    const { activeWorktreeId } = useAppStore.getState()
    if (!activeWorktreeId || focusedTarget()?.environmentId !== environmentId) {
      return
    }
    const focused = terminalId.startsWith(CHAT_HANDLE_PREFIX)
      ? activateStructuredAgentSessionById({
          worktreeId: activeWorktreeId,
          sessionId: terminalId.slice(CHAT_HANDLE_PREFIX.length),
          target: { kind: 'environment', environmentId }
        })
      : focusRendererTerminalHandle(terminalId, environmentId)
    if (focused) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, TAB_ARRIVAL_POLL_MS))
  }
}

/** What main says about a paired frame itself, as opposed to what it passes on to the frame. */
export function usePairedFrameControl(sessionToken: string | null, onLost: () => void): void {
  useEffect(() => {
    const subscribe = window.api?.plugins?.subscribePanelPush
    if (!sessionToken || !subscribe) {
      return
    }
    return subscribe(sessionToken, (raw) => {
      const control = pluginPairedFrameControlSchema.safeParse(raw)
      if (!control.success) {
        return
      }
      if (control.data.kind === 'paired-lost') {
        onLost()
      } else if (control.data.kind === 'paired-open-file') {
        void openServerFile(control.data)
      } else {
        void focusServerTerminal(control.data.environmentId, control.data.terminalId)
      }
    })
  }, [onLost, sessionToken])
}
