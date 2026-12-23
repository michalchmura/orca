// What this runtime knows of its agents' usage, for where its bots' chats run next.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BotAgentRoom } from './bot-agent-room'
import { BotAgentRouting, setBotAgentRouting } from './bot-agent-routing'
import { noteBotChat } from './bot-claude-account-note'

export function installBotAgentRouting(runtime: () => OrcaRuntimeService): BotAgentRouting {
  const settings = () => runtime().peekStore()?.getSettings()
  const routing = new BotAgentRouting({
    room: new BotAgentRoom({
      settings,
      saveCooldowns: (patch) => {
        runtime().peekStore()?.updateSettings?.(patch)
      },
      spentUntil: (provider, account, demand, now) =>
        runtime()
          .getAutomaticSwitchRuntime()
          .adapters.get(provider)
          ?.targetHold?.(account, demand, now),
      claudeAccountOf: (botId) => runtime().botClaudeAccounts.accountOf(botId),
      claudeAccountIsOut: (account) => runtime().botClaudeAccounts.isOut(account)
    }),
    database: (create) =>
      (create ? runtime().getOrchestrationDb() : runtime().getExistingOrchestrationDb())?.db ??
      null,
    tell: noteBotChat,
    settings
  })
  setBotAgentRouting(routing)
  return routing
}
