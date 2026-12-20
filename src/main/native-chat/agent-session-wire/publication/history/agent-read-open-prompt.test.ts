import { expect, it } from 'vitest'
import type {
  AgentJournalApprovalItem,
  AgentJournalQuestionItem,
  AgentJournalResolution
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentReadOpenPrompt } from './agent-read-open-prompt'

// Made up, in the shape of the tokens a worker's prompt carries.
const SECRET = `dcap_${'Ab3_'.repeat(8)}`
const MASK = '[dispatch capability redacted]'
const resolution: AgentJournalResolution = {
  state: 'pending',
  selectedOptionId: null,
  resolvedBy: null,
  resolvedAt: null
}
const approval: AgentJournalApprovalItem = {
  kind: 'approval',
  title: 'Allow Bash?',
  toolName: 'Bash',
  detail: null,
  options: [{ id: 'secret-option-id', label: 'Allow', intent: 'allow_once' }],
  resolution
}

it('masks a token in every text of a prompt, also one split over two lines', () => {
  const texts = `say ${SECRET} now`
  const option = { id: 'choice-1', label: texts, description: texts, preview: texts }
  const prompts = [
    agentReadOpenPrompt({
      ...approval,
      title: texts,
      toolName: texts,
      description: texts,
      decisionReason: texts,
      blockedPath: texts,
      detail: `curl -H ${SECRET.slice(0, 15)}\\\n${SECRET.slice(15)}`,
      options: [option]
    }),
    agentReadOpenPrompt({
      ...approval,
      subject: { kind: 'plan', text: texts },
      options: []
    }),
    agentReadOpenPrompt({
      ...approval,
      subject: { kind: 'url', url: `https://example.test/${SECRET}` },
      options: []
    }),
    agentReadOpenPrompt({
      kind: 'question',
      question: texts,
      options: [],
      questions: [
        { id: 'q1', question: texts, header: texts, multiSelect: false, options: [option] }
      ],
      resolution
    })
  ]
  expect(JSON.stringify(prompts)).not.toMatch(/dcap_|Ab3_/)
  expect(prompts[0]).toMatchObject({
    title: `say ${MASK} now`,
    description: `say ${MASK} now`,
    detail: `curl -H ${MASK}\n${MASK}`,
    options: [{ label: `say ${MASK} now`, preview: `say ${MASK} now` }]
  })
})

it('cuts long texts after masking, marks the prompt, and keeps every choice’s label', () => {
  const cut = agentReadOpenPrompt({ ...approval, detail: `${'x'.repeat(15_990)} ${SECRET} tail` })
  expect(cut.detail).toBe(`${'x'.repeat(15_990)} ${MASK.slice(0, 9)}…`)
  expect(cut.shortened).toBe(true)
  expect(agentReadOpenPrompt({ ...approval, detail: 'x'.repeat(16_000) })).not.toHaveProperty(
    'shortened'
  )

  const options = Array.from({ length: 64 }, (_, index) => ({
    id: `choice-${index}`,
    label: `Choice ${index}`,
    preview: '界'.repeat(8_000)
  }))
  const body: AgentJournalQuestionItem = {
    kind: 'question',
    question: 'Which?',
    options,
    resolution
  }
  const crowded = agentReadOpenPrompt(body)
  expect(crowded.questions?.[0]?.options.map(({ label }) => label)).toEqual(
    options.map(({ label }) => label)
  )
  expect(crowded.shortened).toBe(true)
  expect(JSON.stringify(crowded).length).toBeLessThan(70_000)
})

it('gives nothing an answer needs: no option, question or prompt ids', () => {
  const question = agentReadOpenPrompt({
    kind: 'question',
    question: 'Which?',
    options: [{ id: 'secret-option-id', label: 'Green' }],
    freeTextQuestionId: 'secret-question-id',
    resolution
  })
  expect(question).toEqual({
    questions: [
      { question: 'Which?', multiSelect: false, freeText: true, options: [{ label: 'Green' }] }
    ]
  })
  expect(agentReadOpenPrompt(approval)).toEqual({
    title: 'Allow Bash?',
    tool: 'Bash',
    options: [{ label: 'Allow', intent: 'allow_once' }]
  })
})
