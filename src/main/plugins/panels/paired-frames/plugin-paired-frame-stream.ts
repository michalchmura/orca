import {
  PLUGIN_PAIRED_FRAME_OPEN_METHOD,
  pluginPairedFrameEventSchema,
  type PluginPairedFrameEvent,
  type PluginPairedFrameProblem,
  type PluginPairedFrameTarget
} from '../../../../shared/plugins/frames/plugin-paired-frame'
import type { PluginFrameSurface } from '../../../../shared/plugins/frames/plugin-panel-shell'
import { subscribeRuntimeEnvironment } from '../../../ipc/runtime-environments/requests/runtime-environment-transport-routing'

export const PAIRED_FRAME_OPEN_TIMEOUT_MS = 15_000

export type PluginPairedFrameRequest = {
  userDataPath: string
  ownerKey: string
  target: PluginPairedFrameTarget
  pluginKey: string
  surface: PluginFrameSurface
  contributionId: string
}

type Ready = Extract<PluginPairedFrameEvent, { type: 'ready' }>

export type PluginPairedFrameStream =
  | { problem: PluginPairedFrameProblem }
  | { ready: Ready; close: () => void; ended: () => boolean }

function problemOfCode(error: unknown): PluginPairedFrameProblem {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'method_not_found'
    ? 'unsupported'
    : 'offline'
}

/** Resolves once the server answers with its page or a refusal, or the connection fails. */
export function openPairedFrameStream(
  request: PluginPairedFrameRequest,
  workspaceId: string | undefined,
  handlers: { push: (push: unknown) => void; lost: (viewerId: string) => void }
): Promise<PluginPairedFrameStream> {
  const { environmentId } = request.target
  const controller = new AbortController()
  let ended = false
  let viewerId: string | null = null
  let stream: { close: () => void } | null = null
  return new Promise((resolve) => {
    const finish = (problem: PluginPairedFrameProblem): void => {
      if (ended) {
        return
      }
      ended = true
      clearTimeout(timer)
      controller.abort(new Error('the connection to the server closed'))
      stream?.close()
      resolve({ problem })
      if (viewerId !== null) {
        handlers.lost(viewerId)
      }
    }
    const timer = setTimeout(() => finish('offline'), PAIRED_FRAME_OPEN_TIMEOUT_MS)
    const onEvent = (event: PluginPairedFrameEvent): void => {
      switch (event.type) {
        case 'ready':
          clearTimeout(timer)
          viewerId = event.viewerId
          resolve({ ready: event, close: () => finish('offline'), ended: () => ended })
          return
        case 'refused':
          finish(event.reason)
          return
        case 'push':
          handlers.push(event.push)
          return
        case 'open-file': {
          const { worktreeId, relativePath } = event
          handlers.push({ kind: 'paired-open-file', environmentId, worktreeId, relativePath })
          return
        }
        case 'focus-terminal':
          handlers.push({
            kind: 'paired-focus-terminal',
            environmentId,
            terminalId: event.terminalId
          })
          return
        case 'end':
          finish('offline')
      }
    }
    subscribeRuntimeEnvironment(
      request.userDataPath,
      environmentId,
      PLUGIN_PAIRED_FRAME_OPEN_METHOD,
      {
        pluginKey: request.pluginKey,
        surface: request.surface,
        contributionId: request.contributionId,
        ...(workspaceId ? { workspaceId } : {})
      },
      PAIRED_FRAME_OPEN_TIMEOUT_MS,
      {
        onEvent: (payload) => {
          if (payload.type === 'response') {
            if (!payload.response.ok) {
              finish(problemOfCode(payload.response.error))
              return
            }
            const event = pluginPairedFrameEventSchema.safeParse(payload.response.result)
            if (event.success && !ended) {
              onEvent(event.data)
            }
          } else if (payload.type !== 'binary') {
            finish(problemOfCode(payload))
          }
        },
        onClose: () => finish('offline')
      },
      () => !ended,
      controller.signal
    ).then(
      (opened) => {
        stream = opened
        if (ended) {
          opened.close()
        }
      },
      (error: unknown) => finish(problemOfCode(error))
    )
  })
}
