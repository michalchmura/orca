// Which Claude account a chat or terminal must run on, whatever the host selects: its bot's own.
import type { CommitMessageAgentEnvironmentResolvers } from '../../../text-generation/execution/commit-message-agent-environment'
import type { ClaudeProfileRouter } from './claude-profile-router'
import { getClaudeProfileRouter } from './claude-profile-installed-router'
import { claudeBotAccountUnavailable } from './claude-profile-launch-errors'
import { pinClaudeProfileRouter } from './claude-profile-pinned-router'

/** A chat with its session, or only a workspace. */
export type ClaudeAccountPlace = { workspaceId: string; sessionId?: string }
type PinnableChat = {
  provider?: string
  sessionId?: string
  location: { workspaceId: string; wslDistro: string | null }
}

type ClaudeAccountPins = {
  pinOf(place: ClaudeAccountPlace): string | undefined
  noteStarted(sessionId: string): void
}
let installed: ClaudeAccountPins | undefined

/** Installed by the runtime that knows its bots; absent, nothing is pinned. */
export function installClaudeAccountPins(pins: ClaudeAccountPins | undefined): void {
  installed = pins
}

/** Binds a chat being created to the bot whose agent creates it, before its account is read. */
export function noteClaudeChatStarted(sessionId: string): void {
  installed?.noteStarted(sessionId)
}

/** A saved account's id or `system`; undefined follows the host selection. */
export function claudePinOfPlace(place: ClaudeAccountPlace): string | undefined {
  return installed?.pinOf(place)
}

export function hasClaudePin(workspaceId: string): boolean {
  return claudePinOfPlace({ workspaceId }) !== undefined
}

export function claudeChatPin(chat: PinnableChat | null | undefined): string | undefined {
  return installed && chat && (chat.provider ?? 'claude') === 'claude'
    ? claudePinOfPlace({ workspaceId: chat.location.workspaceId, sessionId: chat.sessionId })
    : undefined
}

/** The router a Claude chat launches, resumes and reads its account through. */
export function claudeRouterFor(
  chat: PinnableChat | null | undefined
): ClaudeProfileRouter | undefined {
  const router = getClaudeProfileRouter()
  const pin = claudeChatPin(chat)
  if (pin === undefined) {
    return router
  }
  // A pin names an account folder of this host, which no WSL guest reads.
  if (!router || chat?.location.wslDistro) {
    throw claudeBotAccountUnavailable()
  }
  return pinClaudeProfileRouter(router, pin)
}

/** The router of a bot's own account, for `claude` outside a chat; undefined follows the host. */
export function pinnedClaudeRouter(pin: string | undefined): ClaudeProfileRouter | undefined {
  const router = pin === undefined ? undefined : getClaudeProfileRouter()
  if (pin !== undefined && !router) {
    throw claudeBotAccountUnavailable()
  }
  return router && pin !== undefined ? pinClaudeProfileRouter(router, pin) : undefined
}

/** Text generation for a chat (its name), on its bot's own account when it has one. */
export function withBotClaudeAccount(
  resolvers: CommitMessageAgentEnvironmentResolvers | undefined,
  { sessionId, location }: Pick<PinnableChat, 'sessionId' | 'location'>
): CommitMessageAgentEnvironmentResolvers | undefined {
  const router = pinnedClaudeRouter(
    claudePinOfPlace({ workspaceId: location.workspaceId, sessionId })
  )
  return router ? { ...resolvers, prepareForClaudeLaunch: () => router.prepareLaunch() } : resolvers
}
