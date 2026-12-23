// What this runtime knows of its Claude accounts, for the ones standing in for bots' own.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { RateLimitService } from '../rate-limits/service/rate-limit-service'
import type { BotClaudeStandInHost } from './bot-claude-stand-in'

export function botClaudeStandInHost(
  runtime: () => OrcaRuntimeService,
  rateLimits: () => RateLimitService | null
): BotClaudeStandInHost {
  return {
    database: (create) =>
      (create ? runtime().getOrchestrationDb() : runtime().getExistingOrchestrationDb())?.db ??
      null,
    settings: () => runtime().peekStore()?.getSettings(),
    usage: () => rateLimits()?.cachedAccountUsage('claude', true),
    spentUntil: (account, demand, now) =>
      runtime()
        .getAutomaticSwitchRuntime()
        .adapters.get('claude')
        ?.targetHold?.(account, demand, now)
  }
}
