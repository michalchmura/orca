import { BOT_AGENTS, BOT_HELD_BACK_AGENTS, isBotAgent, type Bot } from '../../shared/bot-types'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BotSetupEditSchema, type BotSetupEdit } from '../../shared/rpc-contract/bots-params'
import { getPresentNonBlankStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { CLAUDE_SYSTEM_SIGN_IN } from '../../shared/bots/bot-claude-account'
import { resolveBotClaudeAccount } from '../accounts/account-selection'
import { callBots, findBot } from './bot'

const defaultToNull = (value: string) => (value.toLowerCase() === 'default' ? null : value)
function invalid(message: string): never {
  throw new RuntimeClientError('invalid_argument', message)
}

function parseBotSetSetupEdit(
  flags: Map<string, string | boolean>,
  account: string | undefined
): BotSetupEdit | undefined {
  const rawAgent = getPresentNonBlankStringFlag(flags, 'agent')
  const rawModel = getPresentNonBlankStringFlag(flags, 'model')
  const rawEffort = getPresentNonBlankStringFlag(flags, 'effort')
  if (rawAgent === undefined && rawModel === undefined && rawEffort === undefined) {
    if (account !== undefined) {
      return undefined
    }
    invalid('Pass --agent, --model, --effort, --claude-account, or a combination.')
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

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot set': async ({ flags, client, json }) => {
    const account = getPresentNonBlankStringFlag(flags, 'claude-account')
    const setupEdit = parseBotSetSetupEdit(flags, account)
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
          ...(claudeAccountId !== undefined ? { claudeAccountId } : {})
        }
      })
    } catch (error) {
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
    printResult(result, json, ({ bot: updated }) =>
      [
        setupEdit ? setupLine(updated) : null,
        claudeAccountId === undefined ? null : accountLine(updated, account)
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
