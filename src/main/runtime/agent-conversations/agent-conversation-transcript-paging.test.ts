import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentReadEntry } from '../../../shared/agent-conversations/agent-conversation-contracts'
import { createOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import type { TerminalAgentTranscriptSource } from '../../agent-hooks/server/rows/terminal-agent-directory'
import type { RpcContext } from '../rpc/core'
import { readAgentConversation } from './agent-conversation-read'

let dir: string
let transcript: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orca-agent-read-'))
  transcript = join(dir, 'session.jsonl')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

const row = (index: number, content: unknown, role = 'assistant'): string =>
  `${JSON.stringify({
    type: role,
    uuid: `uuid-${index}`,
    sessionId: 'provider-session',
    timestamp: new Date(1_700_000_000_000 + index).toISOString(),
    message: { role, content }
  })}\n`
const say = (index: number): string => row(index, [{ type: 'text', text: `message ${index}` }])
const tool = (index: number): string =>
  row(index, [{ type: 'tool_use', id: `tool-${index}`, name: 'Read', input: {} }])

function read(options: { limit?: number; messages?: boolean; before?: string }) {
  const source: TerminalAgentTranscriptSource = {
    key: {
      executionHost: 'local',
      wslDistro: '',
      agent: 'claude',
      providerSessionId: 'provider-session',
      locator: ''
    },
    providerSession: { key: 'session_id', id: 'provider-session', transcriptPath: transcript },
    authority: 1
  }
  vi.spyOn(agentHookServer, 'terminalAgentTranscriptSource').mockResolvedValue(source)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a terminal read uses only the sleeping sessions, which the spy ignores.
  const ctx = { runtime: {} } as unknown as RpcContext
  return readAgentConversation(
    ctx,
    { kind: 'terminal', orcaSessionId: createOrcaSessionId(randomUUID) },
    options
  )
}

it('pages a transcript back to its start, leaving out tool calls, without naming its file', async () => {
  const rows = Array.from({ length: 230 }, (_, index) =>
    index % 20 === 0 ? say(index) : tool(index)
  )
  await writeFile(transcript, rows.join(''))
  let before: string | undefined
  let entries: AgentReadEntry[] = []
  for (let page = 0; page < 50 && before !== null; page++) {
    const result = await read({ limit: 3, messages: true, before })
    entries = [...result.entries, ...entries]
    if (result.nextBefore === null) {
      break
    }
    before = result.nextBefore
  }
  expect(entries.map((entry) => entry.kind === 'message' && entry.text)).toEqual(
    [0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200, 220].map((index) => `message ${index}`)
  )
  expect(entries[1]).toMatchObject({ id: 'uuid-20', createdAt: 1_700_000_000_020 })
  expect(JSON.stringify(entries)).not.toContain(dir)
})

it('never calls a terminal message typed by the person', async () => {
  await writeFile(transcript, row(0, 'You have 1 orchestration message', 'user'))
  expect((await read({})).entries).toMatchObject([{ authorType: 'human', typedInOrca: false }])
})

it('refuses a position whose record is no longer there', async () => {
  await writeFile(transcript, [say(0), say(1), say(2)].join(''))
  const before = (await read({ limit: 2 })).nextBefore!
  expect((await read({ before })).entries).toHaveLength(1)

  await writeFile(transcript, [say(7), say(8), say(9)].join(''))
  await expect(read({ before })).rejects.toMatchObject({ code: 'agent_message_not_found' })
  await expect(read({ before: 'made-up' })).rejects.toMatchObject({
    code: 'agent_message_not_found'
  })
})
