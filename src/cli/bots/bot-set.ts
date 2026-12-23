import { BOT_AGENTS, BOT_HELD_BACK_AGENTS, isBotAgent, type Bot } from '../../shared/bot-types'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BotSetupEditSchema, type BotSetupEdit } from '../../shared/rpc-contract/bots-params'
import { getPresentNonBlankStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { CLAUDE_SYSTEM_SIGN_IN } from '../../shared/bots/bot-claude-account'
import { resolveBotClaudeAccount } from '../accounts/account-selection'
import { callBots, findBot } from './bot'
import { formatBotFallbackLine, formatBotShow } from './bot-fallback-format'
import {
  BOT_FALLBACK_HOST_TOO_OLD,
  botFallbackFields,
  botFallbackMode,
  botOwnFallbackEntries,
  isUnsupportedBotFallbackMessage,
  effectiveBotFallbackEntries,
  parseBotFallbackAgents
} from '../../shared/bots/bot-fallback-agents'
import type { SharedFallbackAgentsSettings } from '../../shared/settings/shared-fallback-agents'
import { readSharedFallbackEntries } from '../../shared/settings/fallback-agent-entries'
import {
  FALLBACK_ENTRY_SYNTAX,
  formatFallbackEntry
} from '../../shared/settings/fallback-agent-entry-spec'

const defaultToNull = (value: string) => (value.toLowerCase() === 'default' ? null : value)
function invalid(message: string): never {
  throw new RuntimeClientError('invalid_argument', message)
}

type BotSetFallback = Pick<Bot, 'fallbackMode' | 'fallbackAgents' | 'fallbackEntries'>

function parseBotSetFallback(flags: Map<string, string | boolean>): BotSetFallback | undefined {
  const raw = flags.get('fallback')
  if (raw === undefined) {
    return undefined
  }
  if (typeof raw !== 'string') {
    invalid(
      `--fallback takes shared, none, or an ordered, comma-separated list of ${FALLBACK_ENTRY_SYNTAX}.`
    )
  }
  const parsed = parseBotFallbackAgents(raw)
  if ('error' in parsed) {
    invalid(
      parsed.unknown !== undefined
        ? `Bots can't run on ${parsed.unknown}; use --fallback with shared, none, or agents from: ${BOT_AGENTS.join(', ')}.`
        : `--fallback: ${parsed.error}`
    )
  }
  if (parsed.mode !== 'own') {
    return { fallbackMode: parsed.mode }
  }
  const { fallbackAgents, fallbackEntries } = botFallbackFields('own', parsed.entries)
  // Agent names alone still reach an older host; only models need the newer field.
  return {
    fallbackMode: 'own',
    fallbackAgents: fallbackAgents ?? [],
    ...(fallbackEntries ? { fallbackEntries } : {})
  }
}

/** The host's shared fallback settings, or null when it does not report a list (an older host). */
async function readSharedFallback(
  client: HandlerContext['client']
): Promise<SharedFallbackAgentsSettings | null> {
  try {
    const response = await client.call<{ settings?: SharedFallbackAgentsSettings }>('settings.get')
    const settings = response.result?.settings
    return Array.isArray(settings?.sharedFallbackAgents) ? settings : null
  } catch {
    return null
  }
}

function parseBotSetSetupEdit(
  flags: Map<string, string | boolean>,
  account: string | undefined
): BotSetupEdit | undefined {
  const rawAgent = getPresentNonBlankStringFlag(flags, 'agent')
  const rawModel = getPresentNonBlankStringFlag(flags, 'model')
  const rawEffort = getPresentNonBlankStringFlag(flags, 'effort')
  if (rawAgent === undefined && rawModel === undefined && rawEffort === undefined) {
    if (account !== undefined || flags.has('fallback')) {
      return undefined
    }
    invalid('Pass --agent, --model, --effort, --claude-account, --fallback, or a combination.')
  }
  if (rawAgent === 'bot') {
    invalid(`--agent bot is only for bot automations; pass one of: ${BOT_AGENTS.join(', ')}.`)
  }
  if (rawAgent !== undefined && !isBotAgent(rawAgent)) {
    const heldBack = BOT_HELD_BACK_AGENTS.some((entry) => entry === rawAgent)
    invalid(
      `Bots can't run on ${rawAgent}${heldBack ? ' yet' : ''}; use one of: ${BOT_AGENTS.join(', ')}.`
    )
  }
  const parsed = BotSetupEditSchema.safeParse({
    ...(rawAgent !== undefined ? { agent: rawAgent } : {}),
    ...(rawModel !== undefined ? { model: defaultToNull(rawModel) } : {}),
    ...(rawEffort !== undefined ? { effort: defaultToNull(rawEffort) } : {})
  })
  if (!parsed.success) {
    invalid(parsed.error.issues[0]?.message ?? 'Invalid launch choice')
  }
  return parsed.data
}

const ACCOUNT_UNSUPPORTED =
  'The Orca running this bot cannot give a bot its own Claude account. Update Orca on that host and try again.'

const isUnsupportedKeyError = (error: unknown, key: 'setupEdit' | 'claudeAccountId') =>
  error instanceof RuntimeClientError &&
  error.code === 'invalid_argument' &&
  new RegExp(`unrecognized key.*${key}`, 'i').test(error.message)

const isUnsupportedFallbackError = (error: unknown) =>
  error instanceof RuntimeClientError &&
  error.code === 'invalid_argument' &&
  isUnsupportedBotFallbackMessage(error.message)

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot show': async ({ flags, client, json }) => {
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const shared = await readSharedFallback(client)
    const effective =
      shared === null && botFallbackMode(bot) === 'shared'
        ? null
        : effectiveBotFallbackEntries(bot, shared)
    console.log(
      json
        ? JSON.stringify(
            {
              ok: true,
              result: {
                id: bot.id,
                name: bot.name,
                agent: bot.agent,
                fallbackMode: botFallbackMode(bot),
                fallbackAgents: bot.fallbackAgents ?? [],
                fallbackEntries: botOwnFallbackEntries(bot),
                sharedFallbackAgents: shared ? (shared.sharedFallbackAgents ?? []) : null,
                sharedFallbackEntries: shared ? readSharedFallbackEntries(shared) : null,
                effectiveFallbackAgents: effective?.map(formatFallbackEntry) ?? null,
                effectiveFallbackEntries: effective,
                lastFallback: bot.lastFallback ?? null
              }
            },
            null,
            2
          )
        : formatBotShow(bot, shared)
    )
  },
  'bot set': async ({ flags, client, json }) => {
    const account = getPresentNonBlankStringFlag(flags, 'claude-account')
    const setupEdit = parseBotSetSetupEdit(flags, account)
    const fallback = parseBotSetFallback(flags)
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const claudeAccountId =
      account === undefined ? undefined : await resolveBotClaudeAccount(client, account)
    const botToken = !client.isRemote ? readInjectedBotToken() : undefined
    let result: Awaited<ReturnType<typeof callBots<{ bot: Bot }>>>
    try {
      result = await callBots<{ bot: Bot }>(client, 'bots.update', {
        botId: bot.id,
        ...(botToken ? { botToken } : {}),
        updates: {
          ...(setupEdit ? { setupEdit } : {}),
          ...(claudeAccountId !== undefined ? { claudeAccountId } : {}),
          ...fallback
        }
      })
    } catch (error) {
      if (isUnsupportedFallbackError(error)) {
        throw new RuntimeClientError('incompatible_runtime', BOT_FALLBACK_HOST_TOO_OLD)
      }
      if (isUnsupportedKeyError(error, 'claudeAccountId')) {
        throw new RuntimeClientError('incompatible_runtime', ACCOUNT_UNSUPPORTED)
      }
      if (isUnsupportedKeyError(error, 'setupEdit')) {
        throw new RuntimeClientError(
          'incompatible_runtime',
          'The host running this bot is on an older Orca build that does not support validated bot setup edits yet. Update Orca on that host and try again.'
        )
      }
      throw error
    }
    // A host that drops fields it does not know changed nothing.
    if (
      claudeAccountId !== undefined &&
      (result.result.bot.claudeAccountId ?? null) !== claudeAccountId
    ) {
      throw new RuntimeClientError('incompatible_runtime', ACCOUNT_UNSUPPORTED)
    }
    const shared = fallback ? await readSharedFallback(client) : null
    printResult(result, json, ({ bot: updated }) =>
      [
        setupEdit ? setupLine(updated) : null,
        claudeAccountId === undefined ? null : accountLine(updated, account),
        fallback ? `${updated.name}'s ${formatBotFallbackLine(updated, shared)}` : null
      ]
        .filter((line) => line !== null)
        .join('\n')
    )
  }
}

function setupLine(updated: Bot): string {
  const model = updated.launch?.model ?? 'the default model'
  const effort = updated.launch?.options?.effort
  return `Updated ${updated.name}'s default for future chats and automations to ${updated.agent} with ${model}${effort ? ` (effort ${effort})` : ''}. On hosts that sync bot settings to open chats, chats using its defaults switch on their next turn.`
}

function accountLine(updated: Bot, account: string | undefined): string {
  return updated.claudeAccountId
    ? `${updated.name} and its workers now run Claude on ${account === CLAUDE_SYSTEM_SIGN_IN ? "this computer's own sign-in" : account}, whatever this computer selects; at its limit they go on with the next saved account that has room, if this computer switches accounts automatically. Open chats and workers move with the next message they get after finishing their work in progress.`
    : `${updated.name} and its workers follow this computer's Claude account selection again.`
}
