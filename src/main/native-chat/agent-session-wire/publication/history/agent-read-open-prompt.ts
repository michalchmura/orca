import {
  AGENT_READ_PROMPT_TEXT_MAX,
  AGENT_READ_PROMPT_TOTAL_MAX,
  type AgentReadPrompt,
  type AgentReadPromptOption
} from '../../../../../shared/agent-conversations/agent-conversation-contracts'
import type {
  AgentJournalApprovalItem,
  AgentJournalPromptOption,
  AgentJournalQuestionItem
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  isPlanApprovalSubject,
  isUrlApprovalSubject
} from '../../../../../shared/agent-session/requests/prompts/agent-session-approval-subject'
import { agentSessionPromptQuestions } from '../../../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { ellipsizeCodeUnits } from '../../../../../shared/text/surrogate-safe-text-slice'
import { replaceWrappedDispatchCapabilities } from '../../../../runtime/orchestration/terminal-authority/views/worker-terminal-redaction'

/** An open prompt for `orca agent read`, masked before it is cut so a cut never splits a token. */
export function agentReadOpenPrompt(
  body: AgentJournalApprovalItem | AgentJournalQuestionItem
): AgentReadPrompt {
  const texts = new PromptTexts()
  const prompt: AgentReadPrompt =
    body.kind === 'approval' ? approvalPrompt(body, texts) : questionPrompt(body, texts)
  return { ...prompt, ...(texts.shortened ? { shortened: true } : {}) }
}

class PromptTexts {
  shortened = false
  private left = AGENT_READ_PROMPT_TOTAL_MAX

  text(value: string): string {
    const masked = replaceWrappedDispatchCapabilities(value).value
    const limit = Math.min(AGENT_READ_PROMPT_TEXT_MAX, this.left)
    this.left -= Math.min(masked.length, limit)
    this.shortened ||= masked.length > limit
    return ellipsizeCodeUnits(masked, limit)
  }

  /** The field under its name, or nothing when the prompt has no such text. */
  field<K extends string>(key: K, value: string | null | undefined): Partial<Record<K, string>> {
    const fields: Partial<Record<string, string>> = value ? { [key]: this.text(value) } : {}
    return fields
  }
}

function approvalPrompt(body: AgentJournalApprovalItem, texts: PromptTexts): AgentReadPrompt {
  const { subject } = body
  const plan = isPlanApprovalSubject(subject) ? subject.text : null
  return {
    ...texts.field('title', body.title),
    ...texts.field('tool', body.toolName),
    ...texts.field('description', body.description),
    ...texts.field('reason', body.decisionReason),
    // A plan's detail repeats its text.
    ...(plan ? texts.field('plan', plan) : texts.field('detail', body.detail)),
    ...texts.field('url', isUrlApprovalSubject(subject) ? subject.url : null),
    ...texts.field('path', body.blockedPath),
    options: promptOptions(body.options, texts)
  }
}

function questionPrompt(body: AgentJournalQuestionItem, texts: PromptTexts): AgentReadPrompt {
  return {
    questions: agentSessionPromptQuestions(body).map((question) => ({
      question: texts.text(question.question),
      ...texts.field('header', question.header),
      multiSelect: question.multiSelect,
      ...(question.freeTextQuestionId ? { freeText: true as const } : {}),
      options: promptOptions(question.options, texts)
    }))
  }
}

function promptOptions(
  options: readonly AgentJournalPromptOption[],
  texts: PromptTexts
): AgentReadPromptOption[] {
  // Labels first: a long preview must not use up what the choices need.
  const labels = options.map((option) => texts.text(option.label))
  return options.map((option, index) => ({
    label: labels[index] ?? '',
    ...texts.field('description', option.description),
    ...texts.field('preview', option.preview),
    ...(option.intent ? { intent: option.intent } : {})
  }))
}
