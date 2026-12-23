import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { getDefaultSettings } from '../../shared/orca-profiles/constants'
import {
  claudeRouterFor,
  installClaudeAccountPins
} from '../claude-accounts/profiles/routing/claude-account-pins'
import { installClaudeProfileRouter } from '../claude-accounts/profiles/routing/claude-profile-installed-router'
import { ClaudeProfileRouter } from '../claude-accounts/profiles/routing/claude-profile-router'
import { claudeStateFile } from '../claude-accounts/sign-in/claude-account-folder'
import { onwardAdapterMethods } from '../providers/accounts/automatic-switch-onward'
import { BOT_WORK_CHOICE_DEFAULTS } from '../../shared/bots/settings/bot-work-choices'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { DispatchCreator } from '../runtime/orchestration/db/dispatch-depth'
import type { BotWorkspacePlaceStore } from './workspaces/bot-workspace-place'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runWithActiveRpcCaller } from '../runtime/rpc/callers/active-call'
import { LOCAL_CLI_RPC_CALLER } from '../runtime/rpc/callers/rpc-caller-identity'
import type { RpcContext } from '../runtime/rpc/core'
import { updateBot } from '../runtime/rpc/methods/bots-update'
import { BotClaudeAccounts } from './bot-claude-account'
import { botShareListedBots } from './team-share/bot-share-access'

vi.mock(
  '../runtime/orchestration/addressing/session-lineage/structured-session-lineage',
  async (original) => ({
    ...(await original<object>()),
    readAgentSessionRecordStore: () => ({
      getRecord: (id: string) =>
        chats[id] ? { sessionId: id, location: { workspaceId: chats[id] } } : null,
      listRecords: () => []
    })
  })
)

const [HOME_CHAT, WORKER, NESTED, REOPENED, OWNER_CHAT, OTHER_CHAT] = [1, 2, 3, 4, 5, 6].map(
  (n) => `${n}0000000-0000-4000-8000-000000000000`
)
const ELSEWHERE = 'repo::/elsewhere'
const chats: Record<string, string> = {
  [HOME_CHAT]: 'folder:home-a',
  [OTHER_CHAT]: 'folder:home-b',
  [WORKER]: ELSEWHERE,
  [NESTED]: ELSEWHERE,
  [REOPENED]: ELSEWHERE,
  [OWNER_CHAT]: ELSEWHERE
}
let db: OrchestrationDb
let bots: Bot[]
let accounts: BotClaudeAccounts

beforeEach(() => {
  db = new OrchestrationDb(':memory:')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these bot fields are read.
  bots = [
    { id: 'a', name: 'a', folderWorkspaceId: 'home-a', members: [], claudeAccountId: 'work' },
    { id: 'b', name: 'b', folderWorkspaceId: 'home-b', members: [] }
  ] as unknown as Bot[]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the database is read.
  const runtime = {
    parts: {
      orchestration: { getOrchestrationDb: () => db, getExistingOrchestrationDb: () => db }
    }
  } as unknown as OrcaRuntimeService
  accounts = new BotClaudeAccounts(
    runtime,
    () => bots,
    () => store
  )
})

afterEach(() => {
  db.close()
  installClaudeAccountPins(undefined)
  installClaudeProfileRouter(undefined)
})

const none = () => undefined
const store: BotWorkspacePlaceStore = {
  getBots: () => bots,
  getFolderWorkspace: none,
  peekWorktreeMetaForHost: none,
  getWorktreeLineage: none,
  getWorkspaceLineage: none,
  getCrossStoreWorkspaceLineage: none
}

const by = (orcaSessionId: string): DispatchCreator => ({
  kind: 'session',
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a UUID is an Orca session id.
  orcaSessionId: orcaSessionId as never
})

/** A worker chat as a build without this feature left it: its Dispatch, and no record of its bot. */
function worker(creator: DispatchCreator, chat?: string, followUpOf?: string): string {
  const { id: runId } = db.runs.createRun({
    objective: 'work',
    coordinatorHandle: 'term_test',
    coordinatorPaneKey: null
  })
  const task = db.tasks.createTask({ spec: 'work', runId })
  const start = { creator, maxDepth: 10, taskId: task.id, startOptions: {} }
  const { id } = db.workerStarts.createStartingWorkerDispatch(start).dispatch
  db.db
    .prepare(
      `UPDATE dispatch_contexts SET assignee_orca_session_id = ?, assignee_handle = ?,
       follow_up_of_dispatch_id = ?, status = 'dispatched' WHERE id = ?`
    )
    .run(chat ?? null, chat ? `structworker_${chat}` : null, followUpOf ?? null, id)
  return id
}
const pinOf = (sessionId: string) => accounts.pinOf({ workspaceId: chats[sessionId]!, sessionId })
const asChat = <T>(chat: string, run: () => T) =>
  runWithActiveRpcCaller(LOCAL_CLI_RPC_CALLER, run, chat)

describe('whose account a chat runs on', () => {
  it('follows workers of any depth, anywhere, started before the bot had an account', () => {
    const first = worker(by(HOME_CHAT), WORKER)
    worker(by(WORKER), NESTED)
    worker(by(OWNER_CHAT), REOPENED, first)
    expect([HOME_CHAT, WORKER, NESTED, REOPENED].map(pinOf)).toEqual(Array(4).fill('work'))
    expect([OTHER_CHAT, OWNER_CHAT].map(pinOf)).toEqual([undefined, undefined])
  })

  it('records a new chat before it has a Dispatch, and keeps it when history is reset', () => {
    accounts.noteStarted(WORKER, worker(by(HOME_CHAT)))
    asChat(HOME_CHAT, () => accounts.noteStarted('70000000-0000-4000-8000-000000000000'))
    db.db.exec('DELETE FROM worker_dispatches; DELETE FROM dispatch_contexts')
    expect(pinOf(WORKER)).toBe('work')
    const launched = { workspaceId: ELSEWHERE, sessionId: '70000000-0000-4000-8000-000000000000' }
    expect(accounts.pinOf(launched)).toBe('work')
    bots[0] = { ...bots[0]!, claudeAccountId: 'system' }
    expect(pinOf(WORKER)).toBe('system')
  })

  it('gives another bot’s worker in the bot’s home to that other bot', () => {
    chats[NESTED] = 'folder:home-a'
    accounts.noteStarted(NESTED, worker(by(OTHER_CHAT)))
    expect(pinOf(NESTED)).toBeUndefined()
    chats[NESTED] = ELSEWHERE
  })

  it('writes nothing while no bot has an account', () => {
    bots = [{ ...bots[0]!, claudeAccountId: undefined }]
    accounts.noteStarted(WORKER, worker(by(HOME_CHAT)))
    const table = "SELECT 1 FROM sqlite_master WHERE name = 'claude_account_bot_chats'"
    expect(db.db.prepare(table).get()).toBeUndefined()
  })

  it('refuses a worker it could not keep on the account, for Claude only', () => {
    const dispatch = worker(by(HOME_CHAT))
    const elsewhere = { workspaceId: ELSEWHERE, claude: true, remote: false }
    expect(() => accounts.refuseTerminalWorker(dispatch, 'claude')).toThrow('not in a terminal')
    expect(() => accounts.refuseTerminalWorker(dispatch, 'codex')).not.toThrow()
    expect(() => accounts.refuseRemoteWorker(by(HOME_CHAT), undefined)).toThrow('another server')
    expect(() => accounts.refuseRemoteWorker(by(OTHER_CHAT), undefined)).not.toThrow()
    expect(() => asChat(HOME_CHAT, () => accounts.pinOfTerminal(elsewhere))).toThrow('as chats')
    expect(accounts.pinOfTerminal(elsewhere)).toBeUndefined()
    const home = { workspaceId: 'folder:home-a', claude: true }
    expect(accounts.pinOfTerminal({ ...home, remote: false })).toBe('work')
    expect(() => accounts.pinOfTerminal({ ...home, remote: true })).toThrow('as chats')
  })
})

describe('the account itself', () => {
  const saved = (id: string) => ({
    id,
    email: `${id}@example.test`,
    authMethod: 'subscription-oauth' as const,
    managedAuthPath: '',
    createdAt: 1,
    lastAuthenticatedAt: 1,
    updatedAt: 1
  })
  let root: string
  let settings: ReturnType<typeof getDefaultSettings>
  let router: ClaudeProfileRouter

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-bot-account-'))
    settings = getDefaultSettings(root)
    settings.claudeManagedAccounts = [saved('work'), saved('host')]
    settings.activeClaudeManagedAccountId = 'host'
    router = new ClaudeProfileRouter({
      getSettings: () => settings,
      dataRoot: root,
      userHome: root,
      env: {},
      refreshWaitMs: 1,
      runSetup: () => new Promise<never>(() => {})
    })
    installClaudeProfileRouter(router)
    for (const id of ['work', 'host']) {
      const home = router.accountHome(id)
      await mkdir(home, { recursive: true })
      await writeFile(join(dirname(home), 'profile.json'), '{}')
      const login = { oauthAccount: { emailAddress: `${id}@example.test` } }
      await writeFile(claudeStateFile(home, root), JSON.stringify(login))
      const token = { claudeAiOauth: { accessToken: 'made-up', refreshToken: 'made-up' } }
      await writeFile(join(home, '.credentials.json'), JSON.stringify(token))
    }
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  const chat = { sessionId: HOME_CHAT, location: { workspaceId: 'folder:home-a', wslDistro: null } }
  const launch = (of = chat) => claudeRouterFor(of)!.prepareLaunch()

  it('launches on the bot’s account, whatever the host selects, and leaves the host alone', async () => {
    const home = router.accountHome('work')
    const launched = await launch()
    expect(launched).toMatchObject({ configDir: home, provenance: 'profile:work' })
    expect(launched.envPatch).toMatchObject({ CLAUDE_CONFIG_DIR: home })
    expect(launched.envPatch.ORCA_CLAUDE_PROFILE_POINTER).not.toBe(router.pointerPath)
    expect((await router.prepareLaunch()).provenance).toBe('profile:host')
    const other = { ...chat, location: { ...chat.location, workspaceId: 'folder:home-b' } }
    expect((await launch(other)).provenance).toBe('profile:host')
  })

  it('refuses a signed-out, re-used or removed account instead of using another', async () => {
    const refusal = { reason: 'claudeBotAccountUnavailable' }
    const home = router.accountHome('work')
    await rm(join(home, '.credentials.json'))
    await expect(launch()).rejects.toMatchObject(refusal)
    const login = { oauthAccount: { emailAddress: 'host@example.test' } }
    await writeFile(claudeStateFile(home, root), JSON.stringify(login))
    await expect(launch()).rejects.toMatchObject(refusal)
    settings.claudeManagedAccounts = []
    await expect(launch()).rejects.toMatchObject(refusal)
  })

  it('does not take the host’s other account for a new sign-in, which restarted chats without end', () => {
    const blocked = onwardAdapterMethods('claude', () => settings).isSignedOutContinueBlocked!
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these record fields are read.
    const record = { ...chat, provider: 'claude' } as never
    expect(blocked(record, 2, 'work', 'cut', 'signed-out')).toBe(true)
    settings.claudeManagedAccounts = [{ ...saved('work'), lastAuthenticatedAt: 3 }, saved('host')]
    expect(blocked(record, 2, 'work', 'cut', 'signed-out')).toBe(false)
  })

  it('is neither shown to nor changed by a teammate, and only a usable one is saved', async () => {
    const update = vi.fn(async (_id: string, edit: (bot: Bot) => Partial<Bot> | null) => ({
      ...bots[0]!,
      ...edit(bots[0]!)
    }))
    const call = (claudeAccountId: string | null, extra: object = {}) =>
      updateBot(
        { botId: 'a', updates: { claudeAccountId } },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this update reaches only bots.update and the caller fields.
        {
          runtime: {
            parts: { bots: { records: { update, workChoices: () => BOT_WORK_CHOICE_DEFAULTS } } }
          },
          caller: LOCAL_CLI_RPC_CALLER,
          ...extra
        } as unknown as RpcContext
      )
    const scope = { kind: 'bot-share', botId: 'a', accountId: 'teammate' } as const
    await expect(call(null, { callerScope: scope })).rejects.toThrow("Only the bot's owner")
    await expect(call('gone')).rejects.toThrow('not saved on this computer')
    expect(update).not.toHaveBeenCalled()
    expect((await call('work')).bot.claudeAccountId).toBe('work')
    expect(JSON.stringify(botShareListedBots(bots, scope))).not.toContain('work')
  })
})

describe('the account standing in for a bot’s own', () => {
  const NOW = 1_000_000
  const HOUR = 60 * 60_000
  let now: number
  let spent: Record<string, number>
  let settings: ReturnType<typeof getDefaultSettings>
  const start = () => {
    accounts = new BotClaudeAccounts(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the database is read.
      {
        parts: {
          orchestration: { getOrchestrationDb: () => db, getExistingOrchestrationDb: () => db }
        }
      } as unknown as OrcaRuntimeService,
      () => bots,
      () => store,
      {
        database: () => db.db,
        settings: () => settings,
        usage: () => undefined,
        spentUntil: (account, demand, at) => {
          const until = spent[`${account}:${demand.scope}`] ?? 0
          return until > at ? until : undefined
        },
        now: () => now
      }
    )
  }
  const limited = (resetsAt: number, model?: string) =>
    accounts
      .laneOf({ workspaceId: 'folder:home-a', sessionId: HOME_CHAT })!
      .select('next', [{ sessionId: HOME_CHAT, resetsAt, ...(model ? { model } : {}) }])

  beforeEach(() => {
    now = NOW
    spent = {}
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
    start()
  })

  it('moves the bot with its workers and no other bot, through a restart, until its own resets', () => {
    worker(by(HOME_CHAT), WORKER)
    spent['work:ordinary'] = NOW + HOUR
    limited(NOW + HOUR)
    expect([HOME_CHAT, WORKER, OTHER_CHAT].map(pinOf)).toEqual(['next', 'next', undefined])
    start()
    now = NOW + HOUR - 1
    expect(pinOf(HOME_CHAT)).toBe('next')
    now = NOW + HOUR
    expect([HOME_CHAT, WORKER].map(pinOf)).toEqual(['work', 'work'])
    // Nothing brings the stand-in back by itself.
    start()
    now = NOW
    expect(pinOf(HOME_CHAT)).toBe('work')
  })

  it('waits for the reset the limit named when no cooldown was recorded for it', () => {
    limited(NOW + HOUR)
    expect(pinOf(HOME_CHAT)).toBe('next')
    now = NOW + HOUR
    expect(pinOf(HOME_CHAT)).toBe('work')
  })

  it('returns by the limit of the model that hit it, not another model’s', () => {
    spent['work:fable'] = NOW + HOUR
    limited(NOW + HOUR, 'claude-fable-5')
    expect(pinOf(HOME_CHAT)).toBe('next')
    delete spent['work:fable']
    expect(pinOf(HOME_CHAT)).toBe('work')
  })

  it('stays off an account that is signed out or removed until it is signed in again', () => {
    const [own, next] = settings.claudeManagedAccounts
    settings.claudeManagedAccounts = [{ ...own!, signedOutAt: 5 }, next!]
    limited(0)
    expect(pinOf(HOME_CHAT)).toBe('next')
    settings.claudeManagedAccounts = [next!]
    expect(pinOf(HOME_CHAT)).toBe('next')
    settings.claudeManagedAccounts = [{ ...own!, lastAuthenticatedAt: 6, signedOutAt: 5 }, next!]
    expect(pinOf(HOME_CHAT)).toBe('work')
  })

  it('ends when the owner picks another account or turns automatic switching off', () => {
    spent['work:ordinary'] = NOW + HOUR
    limited(NOW + HOUR)
    bots[0] = { ...bots[0]!, claudeAccountId: 'other' }
    expect(pinOf(HOME_CHAT)).toBe('other')
    bots[0] = { ...bots[0], claudeAccountId: 'work' }
    limited(NOW + HOUR)
    settings.automaticAccountSwitching = false
    expect(pinOf(HOME_CHAT)).toBe('work')
    settings.automaticAccountSwitching = true
    limited(NOW + HOUR)
    expect(pinOf(HOME_CHAT)).toBe('next')
    settings.automaticAccountSwitchingByProvider = { claude: false }
    expect(pinOf(HOME_CHAT)).toBe('work')
  })
})
