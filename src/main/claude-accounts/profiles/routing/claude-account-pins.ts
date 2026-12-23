// Which Claude account a chat or terminal must run on, whatever the host selects: its bot's own.
import type { CommitMessageAgentEnvironmentResolvers } from '../../../text-generation/execution/commit-message-agent-environment'
import type { ClaudeProfileRouter } from './claude-profile-router'
import { getClaudeProfileRouter } from './claude-profile-installed-router'
import { claudeBotAccountUnavailable } from './claude-profile-launch-errors'
import { assertClaudePinUsable, pinClaudeProfileRouter } from './claude-profile-pinned-router'

/** A chat with its session, or only a workspace. */
export type ClaudeAccountPlace = { workspaceId: string; sessionId?: string }
type PinnableChat = {
  provider?: string
  sessionId?: string
  location: { workspaceId: string; wslDistro: string | null }
}

/** One bot with an account of its own, as automatic switching moves it: apart from the host. */
export type ClaudeAccountLane = {
  key: string
  /** The saved account it runs on now; null is this computer's own sign-in. */
  accountId: () => string | null
  /** Moves the bot, and no one else, to `accountId` after `limits` stopped its chats. */
  select: (
    accountId: string,
    limits: readonly { sessionId: string; resetsAt: number; model?: string }[]
  ) => void
}

type ClaudeAccountPins = {
  pinOf(place: ClaudeAccountPlace): string | undefined
  noteStarted(sessionId: string): void
  laneOf?(place: ClaudeAccountPlace): ClaudeAccountLane | undefined
  /** The account that takes over from `pin`, whose login is gone; undefined when none can. */
  replaceUnusable?(place: ClaudeAccountPlace, pin: string): Promise<string | undefined>
  /** The chat is about to launch on `account`. */
  noteLaunch?(sessionId: string, account: string): void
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

export function claudeChatLane(
  chat: PinnableChat | null | undefined
): ClaudeAccountLane | undefined {
  return chat && (chat.provider ?? 'claude') === 'claude'
    ? installed?.laneOf?.({ workspaceId: chat.location.workspaceId, sessionId: chat.sessionId })
    : undefined
}

/** `claudeRouterFor` once an account without a usable login has been replaced by the next one. */
export async function readyClaudeRouterFor(
  chat: PinnableChat
): Promise<ClaudeProfileRouter | undefined> {
  const pin = claudeChatPin(chat)
  const router = getClaudeProfileRouter()
  if (pin !== undefined && router && !chat.location.wslDistro) {
    await assertClaudePinUsable(router, pin).catch(() =>
      installed?.replaceUnusable?.(
        { workspaceId: chat.location.workspaceId, sessionId: chat.sessionId },
        pin
      )
    )
  }
  return claudeRouterFor(chat)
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
  const sessionId = chat?.sessionId
  return pinClaudeProfileRouter(router, pin, () => {
    if (sessionId) {
      installed?.noteLaunch?.(sessionId, pin)
    }
  })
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
