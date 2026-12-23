// The saved Claude account that stands in for a bot's own one while that one is out of usage or signed out.
import { isAutomaticSwitchingOn } from '#shared/settings/automatic-account-switching'
import {
  deriveAccountQuotaDemand,
  type AccountQuotaDemand
} from '../../shared/agent-accounts/next-account-in-order'
import { getManagedAccountDisplayName } from '../../shared/agent-accounts/managed-account-display-names'
import { getObservedAccountUsage } from '../../shared/agent-usage/rate-limits/account-usage-observations'
import { usageSignedOutAt } from '../../shared/agent-usage/rate-limits/usage-sign-out'
import { CLAUDE_SYSTEM_SIGN_IN } from '../../shared/bots/bot-claude-account'
import { getClaudeProfileRouter } from '../claude-accounts/profiles/routing/claude-profile-installed-router'
import { assertClaudePinUsable } from '../claude-accounts/profiles/routing/claude-profile-pinned-router'
import type { AccountSwitchSettings } from '../providers/accounts/automatic-switch-reason'
import type { RateLimitService } from '../rate-limits/service/rate-limit-service'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

type Database = OrchestrationDb['db']

export type BotClaudeStandInHost = {
  /** The database if it is open; `create` opens it. */
  database(create: boolean): Database | null
  settings(): AccountSwitchSettings | undefined
  usage(): ReturnType<RateLimitService['cachedAccountUsage']> | undefined
  /** Undefined while the account has room or is unknown; else when it frees, null when unknown. */
  spentUntil(
    account: string | null,
    demand: AccountQuotaDemand,
    now: number
  ): number | null | undefined
  now?: () => number
}

type StandIn = {
  own: string
  account: string
  /** The own account's reset, kept only where no cooldown records it. */
  until: number
  model: string | null
}
type StandInRow = StandIn & { bot_id: string }

const RECHECK_LOGIN_MS = 30_000
const accountIdOf = (account: string) => (account === CLAUDE_SYSTEM_SIGN_IN ? null : account)

/** Kept per bot, so its chats, runs and workers move together and nobody else's do. */
export class BotClaudeStandIns {
  private standIns: Map<string, StandIn> | undefined
  /** Accounts a launch found without a usable login, by when that was last checked. */
  private readonly unusable = new Map<string, number>()

  constructor(private readonly host: BotClaudeStandInHost) {}

  private now = (): number => this.host.now?.() ?? Date.now()

  private load(): Map<string, StandIn> {
    if (this.standIns) {
      return this.standIns
    }
    const db = this.host.database(false)
    if (!db) {
      return new Map()
    }
    db.exec(
      'CREATE TABLE IF NOT EXISTS claude_account_bot_stand_ins (bot_id TEXT PRIMARY KEY, own TEXT NOT NULL, account TEXT NOT NULL, until INTEGER NOT NULL, model TEXT)'
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the table above pins every column.
    const rows = db
      .prepare('SELECT bot_id, own, account, until, model FROM claude_account_bot_stand_ins')
      .all() as StandInRow[]
    this.standIns = new Map(rows.map(({ bot_id, ...row }) => [bot_id, row]))
    return this.standIns
  }

  /** The account the bot's next launch runs on: its own as soon as that one can take it. */
  accountFor(botId: string, own: string): string {
    const settings = this.host.settings()
    const standIn = this.load().get(botId)
    if (!standIn || !settings) {
      return standIn?.account ?? own
    }
    if (
      standIn.own !== own ||
      !isAutomaticSwitchingOn(settings, 'claude') ||
      this.ownIsBack(standIn, settings)
    ) {
      this.load().delete(botId)
      this.host
        .database(true)
        ?.prepare('DELETE FROM claude_account_bot_stand_ins WHERE bot_id = ?')
        .run(botId)
      return own
    }
    return standIn.account
  }

  private ownIsBack({ own, until, model }: StandIn, settings: AccountSwitchSettings): boolean {
    const now = this.now()
    return (
      now >= until && !this.isOut(own, settings) && this.spentUntil(own, model, now) === undefined
    )
  }

  private spentUntil(account: string, model: string | null, now: number) {
    const demand = deriveAccountQuotaDemand({ provider: 'claude', ...(model ? { model } : {}) })
    return this.host.spentUntil(accountIdOf(account), demand, now)
  }

  /** Removed, or signed out since it last signed in. */
  isOut(account: string, settings = this.host.settings()): boolean {
    if (this.unusable.has(account)) {
      this.recheckLogin(account)
      return true
    }
    if (account === CLAUDE_SYSTEM_SIGN_IN) {
      return false
    }
    const saved = settings?.claudeManagedAccounts?.find(({ id }) => id === account)
    const usage = this.host.usage()
    const reading =
      usage &&
      getObservedAccountUsage(usage, { accountId: account, runtime: 'host', wslDistro: null })
    const signedOutAt = Math.max(
      saved?.signedOutAt ?? -Infinity,
      (reading && usageSignedOutAt(reading)) ?? -Infinity
    )
    return !saved || saved.lastAuthenticatedAt <= signedOutAt
  }

  private recheckLogin(account: string): void {
    const router = getClaudeProfileRouter()
    if (router && this.now() - (this.unusable.get(account) ?? 0) >= RECHECK_LOGIN_MS) {
      this.unusable.set(account, this.now())
      void assertClaudePinUsable(router, account).then(
        () => this.unusable.delete(account),
        () => {}
      )
    }
  }

  /** The switch moved the bot off the account it ran on. */
  moveTo(
    botId: string,
    own: string,
    account: string,
    limit: { resetsAt: number; model?: string | undefined }
  ): void {
    const standIns = this.load()
    if (account === own) {
      standIns.delete(botId)
      return
    }
    const now = this.now()
    const model = limit.model ?? null
    const away = standIns.get(botId)
    const next: StandIn =
      away?.own === own
        ? { ...away, account }
        : {
            own,
            account,
            until: this.spentUntil(own, model, now) === undefined ? limit.resetsAt : 0,
            model
          }
    this.host
      .database(true)
      ?.prepare(
        'INSERT OR REPLACE INTO claude_account_bot_stand_ins (bot_id, own, account, until, model) VALUES (?, ?, ?, ?, ?)'
      )
      .run(botId, own, account, next.until, next.model)
    this.load().set(botId, next)
  }

  /** The account to launch on in place of `failed`, which has no usable login; undefined when none. */
  async replaceUnusable(botId: string, own: string, failed: string): Promise<string | undefined> {
    const settings = this.host.settings()
    const router = getClaudeProfileRouter()
    if (!settings || !isAutomaticSwitchingOn(settings, 'claude') || !router) {
      return undefined
    }
    this.unusable.set(failed, this.now())
    const { resolveNextHostAccount } = await import('../providers/accounts/next-account-resolution')
    const next = await resolveNextHostAccount({
      provider: 'claude',
      settings,
      observations: this.host.usage(),
      cooldowns: settings.accountCooldowns?.claude,
      launchEnv: process.env,
      activeAccount: {
        id: accountIdOf(failed),
        home:
          failed === CLAUDE_SYSTEM_SIGN_IN ? router.systemDefaultHome() : router.accountHome(failed)
      },
      affectedChats: [],
      skipHistoryCheck: true,
      now: this.now()
    })
    const current = this.accountFor(botId, own)
    if (current !== failed) {
      return current
    }
    if ('reason' in next) {
      next.skipped?.forEach(({ id, reason }) => {
        if (reason === 'notSignedIn') {
          this.unusable.set(id, this.now())
        }
      })
      return undefined
    }
    this.moveTo(botId, own, next.candidate.id, { resetsAt: 0 })
    return next.candidate.id
  }

  label(account: string): string {
    const settings = this.host.settings()
    const saved = settings?.claudeManagedAccounts?.find(({ id }) => id === account)
    return saved
      ? (getManagedAccountDisplayName(settings?.managedAccountDisplayNames, 'claude', account) ??
          saved.email)
      : account === CLAUDE_SYSTEM_SIGN_IN
        ? "this computer's own sign-in"
        : "the bot's own account"
  }
}
