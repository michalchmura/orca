import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { getDefaultSettings } from '../../shared/orca-profiles/constants'
import type { HostUsageLimitCut } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { BotAgentRoom } from './bot-agent-room'
import { BotAgentRouting } from './bot-agent-routing'

const NOW = Date.UTC(2026, 11, 23, 12)
const HOUR = 60 * 60_000
const CODEX = [{ agent: 'codex' as const }]
const OWN = { agent: 'claude' as const }

let db: OrchestrationDb
let settings: ReturnType<typeof getDefaultSettings>
let spent: Record<string, number | null>
let own: string | undefined
let now: number
let told: string[]
let routing: BotAgentRouting

const start = () => {
  routing = new BotAgentRouting({
    room: new BotAgentRoom({
      settings: () => settings,
      saveCooldowns: (patch) => Object.assign(settings, patch),
      spentUntil: (provider, account, _demand, at) => {
        const until = spent[`${provider}:${account}`]
        return until === undefined || (until !== null && until <= at) ? undefined : until
      },
      claudeAccountOf: () => own,
      now: () => now
    }),
    database: () => db.db,
    tell: (_sessionId, _id, text) => told.push(text),
    settings: () => settings
  })
}

beforeEach(() => {
  db = new OrchestrationDb(':memory:')
  settings = getDefaultSettings('/home/test')
  settings.automaticAccountSwitching = true
  settings.claudeManagedAccounts = ['work', 'next'].map((id) => ({
    id,
    email: `${id}@example.test`,
    authMethod: 'subscription-oauth' as const,
    managedAuthPath: '',
    createdAt: 1,
    lastAuthenticatedAt: 1,
    updatedAt: 1
  }))
  settings.activeClaudeManagedAccountId = 'next'
  spent = {}
  own = 'work'
  now = NOW
  told = []
  start()
})
afterEach(() => db.close())

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: routing reads only these bot fields.
const bot = {
  id: 'a',
  name: 'a',
  agent: 'claude',
  fallbackMode: 'own',
  fallbackAgents: ['codex']
} as unknown as Bot
const chat = (provider: string, extra: object = {}) =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: routing reads only these record fields.
  ({ sessionId: 'chat', provider, ...extra }) as unknown as AgentSessionRecord
const next = (provider: string) =>
  routing.nextTurn(chat(provider), bot, provider === 'claude' ? CODEX : [], OWN)?.agent
const open = (provider: string) =>
  routing.open(chat(provider), bot, provider === 'claude' ? CODEX : [], OWN).map((e) => e.agent)

describe('where a bot’s chat runs next', () => {
  it('leaves Claude only once every Claude account is spent', () => {
    spent['claude:work'] = NOW + HOUR
    expect(next('claude')).toBeUndefined()
    spent['claude:next'] = null
    expect(next('claude')).toBe('codex')
    delete spent['claude:next']
    settings.pausedAccounts = { claude: ['next'] }
    expect(next('claude')).toBe('codex')
    settings.pausedAccounts = {}
    settings.claudeManagedAccounts = settings.claudeManagedAccounts.map((account) =>
      account.id === 'next' ? { ...account, signedOutAt: 2 } : account
    )
    expect(next('claude')).toBe('codex')
  })

  it('goes nowhere that is spent too, and says what it waits for', () => {
    spent = {
      'claude:work': NOW + 2 * HOUR,
      'claude:next': NOW + HOUR,
      'codex:null': NOW + 3 * HOUR
    }
    expect([next('claude'), open('claude')]).toEqual([undefined, []])
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the turn is read.
    routing.waits(chat('claude'), bot, { turnItemId: 'turn' } as HostUsageLimitCut)
    expect(told).toHaveLength(1)
    expect(told[0]).toMatch(/^Claude and Codex are out of usage\..*, when Claude resets first\.$/)
  })

  it('returns to the bot’s own account when that has room, also after a restart', () => {
    spent = { 'claude:work': NOW + HOUR, 'claude:next': NOW + 2 * HOUR }
    routing.switched(chat('codex'), bot, true)
    start()
    expect([next('codex'), open('codex')]).toEqual([undefined, []])
    now = NOW + HOUR
    expect([next('codex'), open('codex')]).toEqual(['claude', ['claude']])
    routing.switched(chat('claude'), bot, true)
    start()
    expect(next('codex')).toBeUndefined()
  })

  it('never brings back a chat a person moved', () => {
    routing.switched(chat('codex'), bot, false)
    expect([next('codex'), open('codex')]).toEqual([undefined, []])
    routing.switched(chat('codex'), bot, true)
    routing.switched(chat('codex'), bot, false)
    expect(next('codex')).toBeUndefined()
  })

  it('keeps the limit a chat met as that account’s cooldown, once', () => {
    const record = chat('claude', {
      launchedAccount: {
        fence: 3,
        route: 'managed',
        accountId: 'next',
        accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/next' }
      }
    })
    const cut = {
      turnItemId: 'turn',
      chain: 1,
      fence: 2,
      resetsAt: NOW + 3 * HOUR,
      turnEndedAt: NOW - 1,
      signedOut: { at: NOW - 1, fence: 3, cause: 'quota' as const, resetsAt: NOW + HOUR }
    }
    routing.noteLimit(record, cut)
    expect(Object.entries(settings.accountCooldowns?.claude ?? {})).toEqual([
      [expect.stringContaining('next'), NOW + HOUR]
    ])
    settings.accountCooldowns = {}
    routing.noteLimit(record, cut)
    expect(settings.accountCooldowns).toEqual({})
  })
})
