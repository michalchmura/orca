import { dirname, join } from 'node:path'
import { CLAUDE_SYSTEM_SIGN_IN } from '../../../../shared/bots/bot-claude-account'
import { accountHoldsNoLogin } from '../../selection/claude-account-selection-sync'
import { isClaudeFolderLoginForAccount } from '../../selection/observed-claude-managed-login'
import type { ClaudeProfileRouter } from './claude-profile-router'
import { claudeBotAccountUnavailable } from './claude-profile-launch-errors'

/** Refuses a removed, signed-out or re-used account. */
export async function assertClaudePinUsable(
  router: ClaudeProfileRouter,
  pin: string
): Promise<void> {
  if (pin === CLAUDE_SYSTEM_SIGN_IN) {
    return
  }
  await router.envReady
  const saved = router.savedAccount(pin)
  const login = saved && router.accountLogin(pin)
  if (
    !saved ||
    saved.managedAuthRuntime === 'wsl' ||
    (login
      ? !isClaudeFolderLoginForAccount(router.savedAccounts(), saved, login) ||
        (await accountHoldsNoLogin(router.accountHome(pin)))
      : !router.coveredBySystemDefault(pin))
  ) {
    throw claudeBotAccountUnavailable()
  }
}

/** `router` with one account in place of the host selection. It inherits the host router's live
 *  state (setups, login shell env), and has its own pointer file, so a nested `claude` stays too. */
export function pinClaudeProfileRouter(
  router: ClaudeProfileRouter,
  pin: string,
  onLaunch?: () => void
): ClaudeProfileRouter {
  const pinned: ClaudeProfileRouter = Object.create(router)
  return Object.assign(pinned, {
    pin,
    pointerPath: join(dirname(router.pointerPath), `bot-account-${pin}`),
    selectedProfile: () => (pin === CLAUDE_SYSTEM_SIGN_IN ? null : router.describe(pin)),
    prepareLaunch: async () => {
      await assertClaudePinUsable(router, pin)
      const preparation = await router.prepareLaunch.call(pinned)
      // The login can go while the account folder refreshes.
      await assertClaudePinUsable(router, pin)
      onLaunch?.()
      return preparation
    }
  })
}
