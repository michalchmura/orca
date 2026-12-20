import { afterEach, expect, it } from 'vitest'
import type { AgentReadEntry } from '../../../../../shared/agent-conversations/agent-conversation-contracts'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalItemBody
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { AgentReadEntryNotFound } from '../../publication/history/agent-read-journal-page'
import {
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_THREAD as THREAD
} from './structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'

let rig: QueuedMessageTestRig | undefined

afterEach(async () => {
  await rig?.dispose()
  rig = undefined
})

const say = (text: string): AgentJournalItemBody => ({
  kind: 'message',
  role: 'assistant',
  blocks: [{ type: 'text', text }]
})
const tool: AgentJournalItemBody = {
  kind: 'tool-call',
  name: 'Read',
  input: {},
  state: 'completed'
}
const clear: AgentJournalItemBody = {
  kind: 'status',
  text: 'Context cleared',
  presentation: 'context-cleared',
  contextClear: { operationId: 'clear-1', afterFence: 1, clearedAt: 1 }
}

async function chatWith(bodies: readonly AgentJournalItemBody[]): Promise<QueuedMessageTestRig> {
  const chat = await createQueuedMessageTestRig({ agent: 'claude' })
  rig = chat
  await append(chat, bodies, 'row')
  return chat
}

async function append(
  chat: QueuedMessageTestRig,
  bodies: readonly AgentJournalItemBody[],
  prefix: string
): Promise<void> {
  const events = chat.providerEvents()
  for (const [index, body] of bodies.entries()) {
    events.appendItem({ provider: 'claude', sessionId: THREAD, uuid: `${prefix}-${index}` }, body, {
      turnScope: AGENT_JOURNAL_THREAD_SCOPE
    })
    // The journal's queue holds a bounded number of unsaved rows.
    if (index % 100 === 99 || index === bodies.length - 1) {
      expect(await events.written!()).toEqual({ ok: true })
    }
  }
}

async function readBack(
  chat: QueuedMessageTestRig,
  limit: number,
  messages?: boolean
): Promise<{ entries: AgentReadEntry[]; pages: number }> {
  let before: string | undefined
  let entries: AgentReadEntry[] = []
  for (let pages = 1; pages < 100; pages++) {
    const page = await chat.host.reads.agentReadPage(SESSION, limit, { messages, before })
    entries = [...page.entries, ...entries]
    if (page.nextBefore === null) {
      return { entries, pages }
    }
    before = page.nextBefore
  }
  throw new Error('paging never reached the start')
}

const texts = (entries: readonly AgentReadEntry[]): string[] =>
  entries.map((entry) => (entry.kind === 'message' ? entry.text : entry.kind))

it('pages messages back to the start across long runs of tool calls, skipping and repeating none', async () => {
  const chat = await chatWith([
    say('one'),
    say('two'),
    ...Array.from({ length: 900 }, () => tool),
    say('three'),
    ...Array.from({ length: 210 }, () => tool),
    say('four')
  ])
  const read = await readBack(chat, 2, true)
  expect(texts(read.entries)).toEqual(['one', 'two', 'three', 'four'])
  expect(new Set(read.entries.map((entry) => entry.id)).size).toBe(4)
  expect((await readBack(chat, 100)).entries).toHaveLength(1114)
})

it('gets past a message that fills a whole history window', async () => {
  const chat = await chatWith([say('first'), say('x'.repeat(1900 * 1024)), say('last')])
  expect(texts((await readBack(chat, 1)).entries).map((text) => text.slice(0, 5))).toEqual([
    'first',
    'xxxxx',
    'last'
  ])
})

it('never reads what /clear put away, also by an id read before it', async () => {
  const chat = await chatWith([say('old one'), say('old two')])
  const old = (await chat.host.reads.agentReadPage(SESSION, 10)).entries
  await append(chat, [clear, say('new')], 'after')

  expect(texts((await readBack(chat, 1)).entries)).toEqual(['Context cleared', 'new'])
  await expect(
    chat.host.reads.agentReadPage(SESSION, 10, { before: old[1]!.id })
  ).rejects.toBeInstanceOf(AgentReadEntryNotFound)
  await expect(
    chat.host.reads.agentReadPage(SESSION, 10, { before: 'orca:gone' })
  ).rejects.toBeInstanceOf(AgentReadEntryNotFound)
})

it('shows an open prompt whole and a closed one as its masked line, without a token in either', async () => {
  const token = `dcap_${'Ab3_'.repeat(8)}`
  const approval = (state: 'pending' | 'cancelled'): AgentJournalItemBody => ({
    kind: 'approval',
    title: `Allow ${token}?`,
    detail: `echo ${token}`,
    options: [{ id: 'allow', label: 'Allow', intent: 'allow_once' }],
    resolution: { state, selectedOptionId: null, resolvedBy: null, resolvedAt: null }
  })
  const chat = await chatWith([approval('cancelled'), approval('pending')])
  const { entries } = await chat.host.reads.agentReadPage(SESSION, 5)
  const text = 'Allow [dispatch capability redacted]?'
  expect(entries).toMatchObject([
    { kind: 'approval', text, pending: false },
    { text, pending: true, prompt: { title: text, detail: 'echo [dispatch capability redacted]' } }
  ])
  expect(entries[0]).not.toHaveProperty('prompt')
  expect(JSON.stringify(entries)).not.toContain('Ab3_')
})
