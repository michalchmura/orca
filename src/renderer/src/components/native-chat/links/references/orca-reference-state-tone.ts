import type { AgentDotState } from '@/components/agent/status/AgentStateDot'
import type { BotItemStatus } from '../../../../../../shared/bots/bot-items'

const WORKING = 'text-agent-working-text'
const NEEDS_YOU = 'text-agent-question-text'
const DONE = 'text-status-success'
const QUIET = 'text-muted-foreground'

export const AGENT_STATE_TONE: Record<AgentDotState, string> = {
  working: WORKING,
  monitoring: WORKING,
  blocked: NEEDS_YOU,
  waiting: NEEDS_YOU,
  permission: NEEDS_YOU,
  failed: 'text-destructive',
  done: DONE,
  interrupted: QUIET,
  idle: QUIET,
  unverifiable: QUIET,
  unconfirmed: QUIET
}

export const BOT_ITEM_STATE_TONE: Record<BotItemStatus, string> = {
  planned: QUIET,
  working: WORKING,
  waiting: QUIET,
  needs_you: NEEDS_YOU,
  done: DONE,
  canceled: QUIET
}
