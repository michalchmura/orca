import type { Bot } from '../bot-types'
import type { GlobalSettings } from '../settings/global-settings-types'
import {
  getManagedAccountDisplayName,
  getManagedAccountInlineLabel
} from '../agent-accounts/managed-account-display-names'

/** `claudeAccountId` of a bot on this computer's own Claude sign-in. */
export const CLAUDE_SYSTEM_SIGN_IN = 'system'

type Accounts = Partial<
  Pick<GlobalSettings, 'claudeManagedAccounts' | 'managedAccountDisplayNames'>
>

/** A roster entry's `claudeAccount`, for the owner's own list; absent follows the host selection. */
export function botClaudeAccountField(
  bot: Pick<Bot, 'claudeAccountId'>,
  settings: Accounts = {}
): { claudeAccount?: string } {
  const claudeAccount = label(bot, settings)
  return claudeAccount ? { claudeAccount } : {}
}

/** Each bot's `botClaudeAccountField` by bot id. */
export function botClaudeAccountFields(
  bots: readonly Pick<Bot, 'id' | 'claudeAccountId'>[],
  settings?: Accounts,
  /** The account standing in for a bot's own one now. */
  standIn?: (botId: string) => string | undefined
): Map<string, { claudeAccount?: string }> {
  return new Map(
    bots.map((bot) => {
      const field = botClaudeAccountField(bot, settings)
      const now = field.claudeAccount && standIn?.(bot.id)
      return [bot.id, now ? { claudeAccount: `${field.claudeAccount}, now on ${now}` } : field]
    })
  )
}

function label(bot: Pick<Bot, 'claudeAccountId'>, settings: Accounts): string | null {
  const id = bot.claudeAccountId
  if (!id || id === CLAUDE_SYSTEM_SIGN_IN) {
    return id ? 'system sign-in' : null
  }
  const account = settings.claudeManagedAccounts?.find((entry) => entry.id === id)
  return account
    ? getManagedAccountInlineLabel({
        email: account.email,
        displayName: getManagedAccountDisplayName(settings.managedAccountDisplayNames, 'claude', id)
      })
    : `removed account ${id}`
}
