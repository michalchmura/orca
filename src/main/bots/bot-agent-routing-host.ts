// What this runtime knows of its agents' usage, for where its bots' chats run next.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BotAgentRoom } from './bot-agent-room'
import { BotAgentRouting, setBotAgentRouting } from './bot-agent-routing'
import { noteBotChat } from './bot-claude-account-note'

export function installBotAgentRouting(runtime: () => OrcaRuntimeService): BotAgentRouting {
  const settings = () => runtime().parts.host.peekStore()?.getSettings()
  const routing = new BotAgentRouting({
    room: new BotAgentRoom({
      settings,
      saveCooldowns: (patch) => {
        runtime().parts.host.peekStore()?.updateSettings?.(patch)
      },
      spentUntil: (provider, account, demand, now) =>
        runtime()
          .parts.usageLimits.getAutomaticSwitchRuntime()
          .adapters.get(provider)
          ?.targetHold?.(account, demand, now),
      claudeAccountOf: (botId) => runtime().parts.bots.botClaudeAccounts.accountOf(botId),
      claudeAccountIsOut: (account) => runtime().parts.bots.botClaudeAccounts.isOut(account)
    }),
    database: (create) =>
      (create
        ? runtime().parts.orchestration.getOrchestrationDb()
        : runtime().parts.orchestration.getExistingOrchestrationDb()
      )?.db ?? null,
    tell: noteBotChat,
    settings
  })
  setBotAgentRouting(routing)
  return routing
}
