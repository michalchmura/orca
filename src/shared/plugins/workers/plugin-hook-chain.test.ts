import { describe, expect, it } from 'vitest'
import { runPluginHookChain } from './plugin-hook-chain'

describe('runPluginHookChain fail-closed reason', () => {
  it('keeps a throwing hook’s stack and overlong text out of the refusal', async () => {
    const stack = `Error: ${'x'.repeat(7000)}\n    at handler (/home/host-user/.config/orca/plugins/p/index.js:1:1)`
    const outcome = await runPluginHookChain({
      event: 'agent.launch.before',
      payload: {},
      participants: ['local.guard'],
      invoke: async () => {
        throw new Error(stack)
      },
      log: () => {},
      now: () => 0,
      failsClosed: () => true
    })
    expect(outcome.kind).toBe('deny')
    const reason = outcome.kind === 'deny' ? outcome.reason : ''
    expect(reason.startsWith('local.guard failed and denies on error: Error: xxx')).toBe(true)
    expect(reason).not.toContain('/home/host-user')
    expect(reason).not.toContain('\n')
    expect(reason.length).toBeLessThanOrEqual(500)
  })
})
