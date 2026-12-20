import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import {
  PLUGIN_PAIRED_FRAME_CALL_METHOD,
  PLUGIN_PAIRED_FRAME_FOCUS_METHOD,
  type PluginPairedFrameProblem
} from '../../../../shared/plugins/frames/plugin-paired-frame'
import type { PluginFrameGuest } from '../../../../shared/plugins/frames/plugin-frame-bridge'
import {
  normalizePluginErrorCode,
  type PluginHostCallOutcome
} from '../../../../shared/plugins/frames/plugin-protocol'
import { getPluginHostMethodSpec } from '../../../../shared/plugins/workers/plugin-host-api'
import { PLUGIN_PANEL_REQUEST_MAX_TIMEOUT_MS } from '../../../../shared/plugins/workers/plugin-panel-bridge-protocol'
import { resolveEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { sharedHostKey } from '../../../../shared/remote-runtime/pairing/shared-host-keys'
import { parseRelayedWslHostEnvironmentId } from '../../../../shared/remote-runtime/relay/relayed-wsl-host-id'
import { isTeammateViewSelector } from '../../../bots/team-share/teammate-view-caller'
import { callRuntimeEnvironment } from '../../../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { preparePairedFrameGuest } from '../guest-isolation/plugin-frame-guest-sessions'
import { registerPairedFrameRoute, removePairedFrameRoute } from './plugin-paired-frame-registry'
import {
  openPairedFrameStream,
  PAIRED_FRAME_OPEN_TIMEOUT_MS,
  type PluginPairedFrameRequest
} from './plugin-paired-frame-stream'

const CALL_TIMEOUT_MS = PLUGIN_PANEL_REQUEST_MAX_TIMEOUT_MS + 10_000
/** A frame that remounts (a new page, a reload) keeps its stream; one that is gone loses it. */
const RELEASE_AFTER_MS = 10_000

export type PluginPairedFrameOpening = { serverName: string } & (
  | { problem: PluginPairedFrameProblem }
  | { sessionToken: string; guest: PluginFrameGuest; version: string }
)

type Link = { viewerId: string; version: string; guest: PluginFrameGuest; close: () => void }

const callAnswer = lazyZodSchema(() =>
  z.object({
    outcome: z.union([
      z.object({ ok: z.literal(true), value: z.unknown() }),
      z.object({
        ok: z.literal(false),
        code: z.string(),
        error: z.string(),
        retryAfterMs: z.number().optional()
      })
    ])
  })
)

const unavailable = (error: string): PluginHostCallOutcome => ({
  ok: false,
  code: 'unavailable',
  error
})

/** Only servers this person paired: not a teammate's shared agent, nor another machine's WSL. */
function isOwnPairedServer(environmentId: string): boolean {
  return (
    !isTeammateViewSelector(environmentId) &&
    sharedHostKey(environmentId) === null &&
    parseRelayedWslHostEnvironmentId(environmentId) === null
  )
}

/**
 * One paired server's frame in one window. It outlives a dropped connection: the page and its
 * unsent input stay, and a new stream picks up its subscriptions.
 */
class PluginPairedFrameSession {
  readonly sessionToken = randomBytes(32).toString('base64url')
  private link: Link | null = null
  private opening: Promise<PluginPairedFrameOpening> | null = null
  private deliver: ((push: unknown) => void) | null = null
  private readonly events = new Set<unknown>()
  private guestUrl: string | null = null
  private workspaceId: string | undefined
  private released = false
  private releaseTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly request: PluginPairedFrameRequest,
    private readonly serverName: string,
    private readonly onReleased: () => void
  ) {
    registerPairedFrameRoute(this.sessionToken, {
      ownerKey: request.ownerKey,
      call: (action, params) => this.call(action, params),
      openPush: (deliver) => {
        this.deliver = deliver
        this.keep()
      },
      closePush: () => {
        this.deliver = null
        this.releaseSoon()
      }
    })
  }

  async open(workspaceId: string | undefined): Promise<PluginPairedFrameOpening> {
    const moved = workspaceId !== this.workspaceId
    this.workspaceId = workspaceId
    if (!this.deliver) {
      this.releaseSoon()
    }
    if (this.link) {
      if (moved) {
        void this.ask(PLUGIN_PAIRED_FRAME_FOCUS_METHOD, {
          viewerId: this.link.viewerId,
          workspaceId
        }).catch(() => undefined)
      }
      return this.opened(this.link)
    }
    this.opening ??= this.connect(workspaceId).finally(() => {
      this.opening = null
    })
    const result = await this.opening
    // The window moved on while the server answered.
    return this.workspaceId === workspaceId || !this.link ? result : this.open(this.workspaceId)
  }

  release(): void {
    if (this.released) {
      return
    }
    this.released = true
    this.keep()
    this.deliver = null
    removePairedFrameRoute(this.sessionToken)
    this.link?.close()
    this.link = null
    this.onReleased()
  }

  private opened(link: Link): PluginPairedFrameOpening {
    return {
      serverName: this.serverName,
      sessionToken: this.sessionToken,
      guest: link.guest,
      version: link.version
    }
  }

  private keep(): void {
    if (this.releaseTimer) {
      clearTimeout(this.releaseTimer)
      this.releaseTimer = null
    }
  }

  private releaseSoon(): void {
    this.keep()
    this.releaseTimer = setTimeout(
      () => this.release(),
      RELEASE_AFTER_MS + PAIRED_FRAME_OPEN_TIMEOUT_MS
    )
    this.releaseTimer.unref?.()
  }

  private ask(method: string, params: unknown, signal?: AbortSignal) {
    const { userDataPath, target } = this.request
    return callRuntimeEnvironment(
      userDataPath,
      target.environmentId,
      method,
      params,
      CALL_TIMEOUT_MS,
      undefined,
      undefined,
      signal ? { signal } : undefined
    )
  }

  private async connect(workspaceId: string | undefined): Promise<PluginPairedFrameOpening> {
    const { serverName, request } = this
    const opened = await openPairedFrameStream(request, workspaceId, {
      push: (push) => this.deliver?.(push),
      lost: (viewerId) => {
        // Only this stream's own link: a newer one may already have replaced it.
        if (this.link?.viewerId === viewerId) {
          this.link = null
          this.deliver?.({ kind: 'paired-lost' })
        }
      }
    })
    if ('problem' in opened) {
      return { serverName, problem: opened.problem }
    }
    const { ready, close } = opened
    const guest = await preparePairedFrameGuest({
      environmentId: request.target.environmentId,
      serverName,
      pluginKey: request.pluginKey,
      surface: request.surface,
      contributionId: request.contributionId,
      html: ready.html
    })
    if (!guest || this.released || opened.ended()) {
      close()
      return { serverName, problem: 'offline' }
    }
    if (guest.url !== this.guestUrl) {
      // Another page: its own code subscribes again.
      this.events.clear()
      this.guestUrl = guest.url
    }
    this.link = { viewerId: ready.viewerId, version: ready.version, guest, close }
    for (const event of this.events) {
      void this.call('events.subscribe', { event })
    }
    return this.opened(this.link)
  }

  private async call(action: string, params: unknown): Promise<PluginHostCallOutcome> {
    if (getPluginHostMethodSpec(action)?.userActivation === true) {
      return {
        ok: false,
        code: 'not_permitted',
        error: `${action} is not available to a panel that runs on a server`
      }
    }
    const { link } = this
    if (!link) {
      return unavailable(`not connected to ${this.serverName}`)
    }
    try {
      const response = await this.ask(PLUGIN_PAIRED_FRAME_CALL_METHOD, {
        viewerId: link.viewerId,
        action,
        ...(params === undefined ? {} : { params })
      })
      if (!response.ok) {
        return unavailable(response.error.message)
      }
      const { outcome } = callAnswer.parse(response.result)
      if (!outcome.ok) {
        return { ...outcome, code: normalizePluginErrorCode(outcome.code) }
      }
      if (action === 'events.subscribe' && params && typeof params === 'object') {
        this.events.add('event' in params ? params.event : undefined)
      }
      return { ok: true, value: outcome.value }
    } catch (error) {
      return unavailable(error instanceof Error ? error.message : String(error))
    }
  }
}

const sessions = new Map<string, PluginPairedFrameSession>()

/** The server's frame for a window, or why it has none; null when the target is not a server
 *  this person paired. Asking again for a live frame only moves its focused workspace. */
export async function openPairedFrame(
  request: PluginPairedFrameRequest
): Promise<PluginPairedFrameOpening | null> {
  const { environmentId, workspaceId } = request.target
  if (!isOwnPairedServer(environmentId)) {
    return null
  }
  const environment = await resolveEnvironment(request.userDataPath, environmentId).catch(
    () => null
  )
  if (!environment) {
    return null
  }
  const key = JSON.stringify([
    request.ownerKey,
    environment.id,
    request.pluginKey,
    request.surface,
    request.contributionId
  ])
  let session = sessions.get(key)
  if (!session) {
    const created = new PluginPairedFrameSession(
      { ...request, target: { environmentId: environment.id } },
      environment.name,
      () => {
        if (sessions.get(key) === created) {
          sessions.delete(key)
        }
      }
    )
    sessions.set(key, created)
    session = created
  }
  const opened = await session.open(workspaceId)
  if ('problem' in opened && opened.problem !== 'offline') {
    session.release()
  }
  return opened
}

export function releasePairedFramesOf(ownerKey: string): void {
  for (const [key, session] of sessions) {
    if (JSON.parse(key)[0] === ownerKey) {
      session.release()
    }
  }
}
