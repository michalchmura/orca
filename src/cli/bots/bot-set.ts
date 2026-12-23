import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import type { RpcSendParamsExcept } from '#shared/rpc-contract/rpc-send-params'
import { BOT_AGENTS, type Bot } from '../../shared/bot-types'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  BOT_WORK_CHOICE_NAMES,
  type BotWorkChoicesEdit,
  BotWorkChoicesEditSchema
} from '#shared/bots/settings/bot-work-choices'
import { codexModelProviderKey } from '#shared/agent-session/options/model-catalog/codex-provider-model'
import { BotSetupEditSchema, type BotSetupEdit } from '../../shared/rpc-contract/bots-params'
import { getPresentNonBlankStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { resolveBotAgentId } from './bot-agent-id'
import { CLAUDE_SYSTEM_SIGN_IN } from '../../shared/bots/bot-claude-account'
import { resolveBotClaudeAccount } from '../accounts/account-selection'
import { callBots, findBot } from './bot-client'
import { readCallerBot } from './caller-bot'

const defaultToNull = (value: string) => (value.toLowerCase() === 'default' ? null : value)
function invalid(message: string): never {
  throw new RuntimeClientError('invalid_argument', message)
}

async function parseBotSetSetupEdit(
  { flags, client }: Pick<HandlerContext, 'flags' | 'client'>,
  account: string | undefined
): Promise<BotSetupEdit | undefined> {
  const rawAgent = getPresentNonBlankStringFlag(flags, 'agent')
  const rawModel = getPresentNonBlankStringFlag(flags, 'model')
  const rawEffort = getPresentNonBlankStringFlag(flags, 'effort')
  if (rawAgent === undefined && rawModel === undefined && rawEffort === undefined) {
    if (account !== undefined) {
      return undefined
    }
    invalid(
      'Pass --agent, --model, --effort, --claude-account, or a combination; or --code-work, --questions.'
    )
  }
  if (rawAgent === 'bot') {
    invalid(`--agent bot is only for bot automations; pass one of: ${BOT_AGENTS.join(', ')}.`)
  }
  const parsed = BotSetupEditSchema.safeParse({
    ...(rawAgent !== undefined ? { agent: await resolveBotAgentId(client, rawAgent) } : {}),
    ...(rawModel !== undefined ? { model: defaultToNull(rawModel) } : {}),
    ...(rawEffort !== undefined ? { effort: defaultToNull(rawEffort) } : {})
  })
  if (!parsed.success) {
    invalid(parsed.error.issues[0]?.message ?? 'Invalid launch choice')
  }
  return parsed.data
}

/** `--code-work` and `--questions`, `default` as null; null when neither was passed. */
function parseWorkChoices(flags: HandlerContext['flags']): BotWorkChoicesEdit | null {
  const read = (flag: string) => {
    const raw = getPresentNonBlankStringFlag(flags, flag)
    return raw === undefined ? undefined : defaultToNull(raw.toLowerCase())
  }
  const raw = { codeWork: read('code-work'), questions: read('questions') }
  if (raw.codeWork === undefined && raw.questions === undefined) {
    return null
  }
  const parsed = BotWorkChoicesEditSchema.safeParse(raw)
  if (!parsed.success) {
    invalid('Pass --code-work self, workers or default; --questions chat, needs-you or default.')
  }
  return parsed.data
}

const ACCOUNT_UNSUPPORTED =
  'The Orca running this bot cannot give a bot its own Claude account. Update Orca on that host and try again.'

/** An older host refuses a key it does not know; the rest of the command never reached it. */
async function onNewEnoughHost<T>(write: Promise<T>): Promise<T> {
  try {
    return await write
  } catch (error) {
    if (error instanceof RuntimeClientError && error.code === 'invalid_argument') {
      const [, key] =
        /unrecognized key.*(claudeAccountId|setupEdit|codeWork|questions)/i.exec(error.message) ??
        []
      if (key) {
        throw new RuntimeClientError(
          'incompatible_runtime',
          key.toLowerCase() === 'claudeaccountid'
            ? ACCOUNT_UNSUPPORTED
            : 'The host running this bot is on an older Orca build that does not support this setting yet. Update Orca on that host and try again.'
        )
      }
    }
    throw error
  }
}

function savedChoices(who: string, { codeWork, questions }: BotWorkChoicesEdit): string {
  const state = (value: string | null, on: string) =>
    value === null ? 'as the default' : value === on ? 'on' : 'off'
  const saved = [
    codeWork !== undefined &&
      `"${BOT_WORK_CHOICE_NAMES.codeWork}" is ${state(codeWork, 'workers')}`,
    questions !== undefined &&
      `"${BOT_WORK_CHOICE_NAMES.questions}" is ${state(questions, 'needs-you')}`
  ].filter(Boolean)
  return `Saved for ${who}: ${saved.join(', ')}. Open chats follow from their next message; running workers finish and open items stay. If someone asked you for this in chat, tell them in one line what changed.`
}

/** Saves how one bot works, or with `--all-bots` how every bot without its own answer does. */
async function setWorkChoices(
  { flags, client, json }: HandlerContext,
  choices: BotWorkChoicesEdit
): Promise<void> {
  if (['agent', 'model', 'effort', 'claude-account'].some((flag) => flags.has(flag))) {
    invalid(
      'Set --code-work and --questions apart from --agent, --model, --effort and --claude-account.'
    )
  }
  const name = getPresentNonBlankStringFlag(flags, 'bot')
  if (flags.has('all-bots')) {
    if (name || Object.values(choices).includes(null)) {
      invalid('--all-bots takes no --bot, and self|workers or chat|needs-you, not default.')
    }
    const result = await client.call<RpcResultByMethod['settings.update']>('settings.update', {
      botCodeWork: choices.codeWork,
      botQuestions: choices.questions
    } satisfies RpcSendParamsExcept<'settings.update', 'botCodeWork' | 'botQuestions'>)
    printResult(result, json, () => savedChoices('every bot without its own answer', choices))
    return
  }
  const bot = name ? await findBot(client, name) : await readCallerBot(client)
  if (!bot) {
    invalid('Pass --bot <name>, or --all-bots.')
  }
  const botToken = !client.isRemote ? readInjectedBotToken() : undefined
  const result = await callBots(client, 'bots.update', {
    botId: bot.id,
    ...(botToken ? { botToken } : {}),
    updates: choices
  })
  printResult(result, json, (value) => savedChoices(value.bot.name, choices))
}

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot set': async (ctx) => {
    const { flags, client, json } = ctx
    const choices = parseWorkChoices(flags)
    if (choices) {
      await onNewEnoughHost(setWorkChoices(ctx, choices))
      return
    }
    if (flags.has('all-bots')) {
      invalid('--all-bots only goes with --code-work or --questions.')
    }
    const account = getPresentNonBlankStringFlag(flags, 'claude-account')
    const setupEdit = await parseBotSetSetupEdit(ctx, account)
    const bot = await findBot(client, getRequiredStringFlag(flags, 'bot'))
    const claudeAccountId =
      account === undefined ? undefined : await resolveBotClaudeAccount(client, account)
    const botToken = !client.isRemote ? readInjectedBotToken() : undefined
    const result = await onNewEnoughHost(
      callBots(client, 'bots.update', {
        botId: bot.id,
        ...(botToken ? { botToken } : {}),
        updates: {
          ...(setupEdit ? { setupEdit } : {}),
          ...(claudeAccountId !== undefined ? { claudeAccountId } : {})
        }
      })
    )
    // A host that drops fields it does not know changed nothing.
    if (
      claudeAccountId !== undefined &&
      (result.result.bot.claudeAccountId ?? null) !== claudeAccountId
    ) {
      throw new RuntimeClientError('incompatible_runtime', ACCOUNT_UNSUPPORTED)
    }
    printResult(result, json, ({ bot: updated }) =>
      [
        setupEdit ? setupLine(bot, updated) : null,
        claudeAccountId === undefined ? null : accountLine(updated, account)
      ]
        .filter((line) => line !== null)
        .join('\n')
    )
  }
}

function setupLine(bot: Bot, updated: Bot): string {
  const model = updated.launch?.model ?? 'the default model'
  const effort = updated.launch?.options?.effort
  const codexProviderChanged =
    bot.agent === 'codex' &&
    updated.agent === 'codex' &&
    codexModelProviderKey(bot.launch?.model) !== codexModelProviderKey(updated.launch?.model)
  const openChats = codexProviderChanged
    ? 'Chats already started on another Codex provider stay on it; start a new chat to use this one.'
    : 'On hosts that sync bot settings to open chats, chats using its defaults switch on their next turn.'
  return `Updated ${updated.name}'s default for future chats and automations to ${updated.agent} with ${model}${effort ? ` (effort ${effort})` : ''}. ${openChats}`
}

function accountLine(updated: Bot, account: string | undefined): string {
  return updated.claudeAccountId
    ? `${updated.name} and its workers now run Claude on ${account === CLAUDE_SYSTEM_SIGN_IN ? "this computer's own sign-in" : account}, whatever this computer selects; at its limit they go on with the next saved account that has room, if this computer switches accounts automatically. Open chats and workers move with the next message they get after finishing their work in progress.`
    : `${updated.name} and its workers follow this computer's Claude account selection again.`
}
