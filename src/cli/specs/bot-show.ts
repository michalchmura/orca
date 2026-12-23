import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_SET_FLAGS = ['bot', 'agent', 'model', 'effort', 'claude-account', 'fallback']

export const BOT_SET_RUN_NOTES = [
  '--claude-account keeps the bot, its automation runs and its workers on one saved Claude account, whatever `orca account select` picks; `system` is this computer’s own sign-in and `none` follows the selection again. It is their preferred account: at its limit, or once it is signed out or removed, they go on with the next saved Claude account that has room, and they return when it has room again. Nobody else’s account changes, and the chat says so at each switch. This needs Settings > AI Provider Accounts > Switch accounts automatically on that computer; with it off they stop with a message.',
  '--fallback picks what happens when the agent a bot’s chat runs on hits a usage, quota or rate limit. `shared` (the default) follows the shared Fallback agents list in Orca Settings, `none` turns it off, and an ordered, comma-separated list of up to five entries gives the bot its own list. Each entry is `agent[:model[@effort]]` with the model id `orca agent models --agent <agent>` lists, for example `claude:opus@high,claude:sonnet,codex`; no model is the agent’s default. Only a last `@` followed by an effort word splits off the effort, so a model id that holds `:` or `@` (`qwen3:8b`, `model@20250514`) still works. The same agent may appear again with another model. With Settings > AI Provider Accounts > Switch accounts automatically on, every other saved account of that agent that has room goes first. Then the chat continues on the next entry in the list, says so, and returns to the bot’s own agent once that has room; the bot’s workers use the same list; an entry that is the bot’s primary agent on its model is skipped, and an entry with no model skips that agent on any model. With none, the usual recovery, such as waiting for the reset, still applies. Other errors, sign-in problems and an agent picked in the message that hit the limit never move the chat.'
]

export const BOT_SHOW_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'show'],
    summary:
      'Show a bot’s agent, its fallback mode and agents in order with each one’s model and effort, and the last agent a usage limit moved it to',
    usage: 'orca bot show --bot <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: [
      'Set the fallback with `orca bot set --bot <name> --fallback <shared|none|agent[:model[@effort]],…>`. The shared list is edited in Orca Settings.'
    ]
  }
]
