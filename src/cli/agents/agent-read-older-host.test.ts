import { expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { AGENT_CONVERSATION_HANDLERS } from './agent-conversations'

const newest = { orcaSessionId: 'a', kind: 'chat', agent: null, source: 'chat', limited: true }

function read(flags: [string, string | boolean][], result: object) {
  const call = vi.fn(async () => ({ id: 'r', ok: true, result, _meta: { runtimeId: 'h' } }))
  const context = { flags: new Map([['id', 'a'], ...flags]), client: { call }, json: true }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these fields.
  return AGENT_CONVERSATION_HANDLERS['agent read']!(context as unknown as HandlerContext)
}

it("never passes off an older host's newest page as the older one asked for", async () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    const older = { ...newest, entries: [{ kind: 'message', role: 'user', text: 'hi' }] }
    await expect(read([['before', 'x']], older)).rejects.toMatchObject({
      code: 'incompatible_runtime'
    })
    await expect(read([['messages', true]], older)).rejects.toMatchObject({
      code: 'incompatible_runtime'
    })
    await read([], older)
    expect(JSON.parse(output.mock.lastCall![0]).result).toEqual(older)
  } finally {
    output.mockRestore()
  }
})
