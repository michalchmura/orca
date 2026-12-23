// A worker goes on with the agents of the bot that started it, not with the host's shared list.
import {
  effectiveBotFallbackEntries,
  type BotFallbackEntry
} from '../../shared/bots/bot-fallback-agents'
import type { DispatchCreator } from '../runtime/orchestration/db/dispatch-depth'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

/** Undefined when no bot started the worker. */
export function botWorkerFallbackEntries(
  runtime: Partial<Pick<OrcaRuntimeService, 'botClaudeAccounts' | 'peekStore'>>,
  creator: DispatchCreator
): BotFallbackEntry[] | undefined {
  const botId = runtime.botClaudeAccounts?.starterOf(creator)
  const store = botId ? runtime.peekStore?.() : undefined
  const bot = store?.getBots?.().find(({ id }) => id === botId)
  return bot && effectiveBotFallbackEntries(bot, store?.getSettings())
}
