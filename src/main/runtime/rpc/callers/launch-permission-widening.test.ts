import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutomationLaunchSetup } from '../../../../shared/automations/launch/automation-launch-types'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RpcDispatchStreamingOptions } from '../dispatch/dispatcher-stream-options'
import { RpcDispatcher } from '../dispatcher'
import { AGENT_LAUNCH_METHODS } from '../methods/agent-launch/agent-launch'
import { noClientBrowserPages } from '../testing/no-client-browser-pages.test-fixtures'
import { AUTOMATION_METHODS } from '../methods/automations/automations'
import { CLIENT_UI_METHODS } from '../methods/client-state/client-ui'
import { REPO_METHODS } from '../methods/projects/repo'
import { WORKTREE_METHODS } from '../methods/workspaces/worktree'
import { AGENT_SESSION_METHODS } from '../methods/terminal/agent-session'
import { randomUUID } from 'node:crypto'
import { createStructuredAgentSessionOperationId } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'

const person: RpcDispatchStreamingOptions = { caller: { kind: 'desktop' } }
const agent: RpcDispatchStreamingOptions = { caller: { kind: 'local-cli' } }

const reached = vi.fn()
let settings: Record<string, unknown>
let stored: AutomationLaunchSetup & { agentId: string }

function call(method: string, params: Record<string, unknown>, transport = agent) {
  const start = (...args: unknown[]) => {
    reached(...args)
    throw new Error('started')
  }
  const runtime = {
    parts: {
      browser: noClientBrowserPages,
      // The first thing a launch asks its host for.
      catalog: { showTerminalWorkspaceLaunchScope: start },
      commands: {
        automations: {
          show: () => ({ id: 'a1', ...stored }),
          ownerPrecondition: () => null,
          create: start,
          update: start
        },
        clientSettings: { mutateAgentLaunch: start, update: start }
      },
      layout: { answerLayoutWrite: (run: () => unknown) => run() },
      host: {
        getRuntimeId: () => 'test-runtime',
        requireStore: () => ({ getSettings: () => settings })
      },
      launches: { createAgentSession: start, ensureAgentSession: start },
      tabs: { callerTabLists: { holderOf: async () => undefined } },
      workspaceCreation: { dedupeWorktreeCreate: start }
    },
    createFolderWorkspace: start,
    updateRepo: start
  }
  const dispatcher = new RpcDispatcher({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these methods read only the fields above before they start anything.
    runtime: runtime as unknown as OrcaRuntimeService,
    methods: [
      ...AGENT_LAUNCH_METHODS,
      ...AUTOMATION_METHODS,
      ...AGENT_SESSION_METHODS,
      ...WORKTREE_METHODS,
      ...CLIENT_UI_METHODS,
      ...REPO_METHODS
    ]
  })
  return dispatcher.dispatch({ id: 'r1', authToken: 't', method, params }, transport)
}

async function expectRefused(method: string, params: Record<string, unknown>): Promise<void> {
  expect(await call(method, params)).toMatchObject({
    ok: false,
    error: { code: 'invalid_argument', message: expect.stringContaining('Only a person') }
  })
  expect(reached).not.toHaveBeenCalled()
}

async function expectStarted(
  method: string,
  params: Record<string, unknown>,
  transport = agent
): Promise<void> {
  reached.mockClear()
  expect(await call(method, params, transport)).toMatchObject({ error: { message: 'started' } })
  expect(reached).toHaveBeenCalledTimes(1)
}

const launch = { agent: 'claude', target: { kind: 'existing', worktree: 'id:w1' } }
const worktree = { repo: 'id:r1', name: 'probe' }
const folder = { projectGroupId: 'g1', name: 'probe' }
const inNewWorktree = (create: object) => ({
  agent: 'claude',
  target: { kind: 'create-worktree', create: { ...worktree, clientMutationId: 'm1', ...create } }
})
const inNewFolder = (create: object) => ({
  agent: 'claude',
  target: { kind: 'create-folder-workspace', create: { ...folder, ...create } }
})
const full = { permissionMode: 'full-access' }
const terminal = () => ({
  clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
  worktree: 'id:w1',
  agent: 'claude'
})
const resume = {
  kind: 'explicit',
  worktree: 'id:w1',
  agent: 'claude',
  providerSession: { key: 'session_id', id: 's1' }
}
const create = {
  name: 'Probe',
  prompt: 'Check',
  agentId: 'claude',
  workspaceMode: 'existing',
  rrule: 'FREQ=DAILY',
  dtstart: 1
}
const edit = (updates: Record<string, unknown>) => ({ id: 'a1', updates })
const pick = (permissionMode: string) => ({ launchSetupPatch: { choices: { permissionMode } } })

beforeEach(() => {
  reached.mockClear()
  settings = { agentPermissionDefault: 'accept-edits' }
  stored = { agentId: 'claude' }
})

describe('an agent starting a new agent', () => {
  it.each([
    ['agent.launch', { ...launch, chatOptions: { permissionMode: 'full-access' } }],
    ['agent.launch', { ...launch, sessionOptions: { permissionMode: 'auto' } }],
    ['agent.launch', { ...launch, sessionOptions: { mode: 'full-access' } }],
    ['agent.launch', { ...launch, chatOptions: { permissionMode: 'own' } }],
    ['agent.launch', { ...launch, agentArgs: '--dangerously-skip-permissions' }],
    [
      'agent.launchReplay',
      {
        ...launch,
        operationId: createStructuredAgentSessionOperationId(randomUUID),
        chatOptions: { permissionMode: 'full-access' }
      }
    ],
    ['terminal.createAgentSession', { ...terminal(), launchPreferences: { mode: 'full-access' } }],
    [
      'terminal.createAgentSession',
      { ...terminal(), sessionOptions: { permissionMode: 'full-access' } }
    ],
    ['terminal.createAgentSession', { ...terminal(), agentArgs: '--permission-mode auto' }],
    ['terminal.ensureAgentSession', { ...resume, launchPreferences: { mode: 'full-access' } }],
    ['terminal.ensureAgentSession', { ...resume, agentArgs: '--dangerously-skip-permissions' }],
    ['worktree.create', { ...worktree, startupAgent: 'claude', startupSessionOptions: full }],
    [
      'worktree.create',
      {
        ...worktree,
        createdWithAgent: 'claude',
        startupDraft: 'Hi',
        startupLaunchPreferences: { mode: 'full-access' }
      }
    ],
    // No agent named: whichever starts, more than Ask might be more than its setting.
    ['worktree.create', { ...worktree, startupDraft: 'Hi', startupSessionOptions: full }],
    ['worktree.create', { ...worktree, startupAgent: 'claude', startupAgentArgs: '--yolo' }],
    ['folderWorkspace.create', { ...folder, startupAgent: 'claude', startupSessionOptions: full }],
    ['agent.launch', inNewWorktree({ startupSessionOptions: full })],
    ['agent.launch', inNewWorktree({ startupLaunchPreferences: { mode: 'full-access' } })],
    ['agent.launch', inNewWorktree({ startupAgentArgs: '--dangerously-skip-permissions' })],
    ['agent.launch', inNewFolder({ startupSessionOptions: full })]
  ])('%s refuses more access than a person set: %j', expectRefused)

  it('starts with the access a person set, or less', async () => {
    await expectStarted('agent.launch', launch)
    await expectStarted('agent.launch', { ...launch, sessionOptions: { model: 'opus' } })
    for (const permissionMode of ['ask', 'accept-edits']) {
      await expectStarted('agent.launch', { ...launch, chatOptions: { permissionMode } })
    }
    await expectStarted('terminal.createAgentSession', terminal())
    await expectStarted('terminal.ensureAgentSession', resume)
    await expectStarted('worktree.create', worktree)
    await expectStarted('worktree.create', { ...worktree, startupAgent: 'claude' })
    await expectStarted('folderWorkspace.create', { ...folder, startupAgent: 'claude' })
    await expectStarted('agent.launch', inNewWorktree({}))
    settings = { agentPermissionDefault: 'full-access' }
    await expectStarted('agent.launch', {
      ...launch,
      chatOptions: { permissionMode: 'full-access' }
    })
  })

  it("holds to an agent's own setting and its arguments, not only the default", async () => {
    const params = { ...launch, chatOptions: { permissionMode: 'full-access' } }
    settings = {
      agentPermissionDefault: 'full-access',
      agentPermissionOverrides: { claude: 'ask' }
    }
    await expectRefused('agent.launch', params)
    settings = {
      agentPermissionDefault: 'full-access',
      agentDefaultArgs: { claude: '--permission-mode default' }
    }
    await expectRefused('agent.launch', params)
    // The agent's own config may ask for everything, so full access can be more.
    settings = { agentPermissionDefault: 'own' }
    await expectRefused('agent.launch', params)
  })

  it('leaves a person every choice', async () => {
    const params = { ...launch, agentArgs: '--dangerously-skip-permissions' }
    await expectStarted('agent.launch', params, person)
    const chatOptions = { permissionMode: 'full-access' }
    await expectStarted('agent.launch', { ...launch, chatOptions }, person)
    const startup = { startupAgent: 'claude', startupSessionOptions: full }
    await expectStarted('worktree.create', { ...worktree, ...startup }, person)
    await expectStarted('folderWorkspace.create', { ...folder, ...startup }, person)
  })
})

describe('an agent saving an automation', () => {
  const copy = { surface: 'chat', launchPreferences: { permissionMode: 'full-access' } }
  const value = '--dangerously-skip-permissions'
  it.each([
    pick('full-access'),
    pick('own'),
    { launchSetupPatch: { choices: { options: { mode: 'full-access' } } } },
    { launchSetupPatch: { copy } },
    { launchSetupPatch: { copy: { surface: 'terminal', agentArgs: value } } },
    { launchSetupPatch: { arguments: { kind: 'value', value } } },
    { launchSetupPatch: { sources: { arguments: { kind: 'value', value } } } }
  ])('refuses more access than a person set, new or edited: %j', async (setup) => {
    await expectRefused('automation.create', { ...create, ...setup })
    await expectRefused('automation.update', edit(setup))
  })

  it('cannot take back a lower mode that a person gave an automation', async () => {
    settings = { agentPermissionDefault: 'full-access' }
    stored = { agentId: 'claude', launchPreferences: { permissionMode: 'ask' } }
    await expectRefused('automation.update', edit(pick('default')))
    await expectRefused('automation.update', edit(pick('auto')))
    await expectRefused('automation.update', edit({ agentId: 'codex' }))
    await expectRefused(
      'automation.update',
      edit({ launchSetupPatch: { sources: { retiredChoices: ['permissionMode'] } } })
    )
    stored = { agentId: 'claude', launchPreferences: { options: { mode: 'ask' } } }
    await expectRefused('automation.update', edit(pick('auto')))
    stored = { agentId: 'claude', agentArgs: '--permission-mode default' }
    await expectRefused('automation.update', edit(pick('full-access')))
    await expectRefused(
      'automation.update',
      edit({ launchSetupPatch: { arguments: { kind: 'inherit' } } })
    )
    await expectRefused(
      'automation.update',
      edit({ launchSetupPatch: { copy: { surface: 'chat' } } })
    )
  })

  it('cannot shed a lower mode by moving an automation to a custom agent', async () => {
    // A custom agent's automation keeps no mode of its own: it runs with the settings.
    settings = { agentPermissionDefault: 'full-access' }
    stored = { agentId: 'claude', launchPreferences: { permissionMode: 'ask' } }
    await expectRefused('automation.update', edit({ agentId: 'my-agent' }))
    settings = { agentPermissionDefault: 'ask' }
    await expectStarted('automation.update', edit({ agentId: 'my-agent' }))
  })

  it('still creates and edits automations that keep their access', async () => {
    await expectStarted('automation.create', create)
    await expectStarted('automation.create', { ...create, extraAgentArgs: '--model opus' })
    await expectStarted('automation.create', {
      ...create,
      launchSetupPatch: { surface: 'terminal' }
    })
    await expectStarted('automation.create', { ...create, ...pick('ask') })
    // A person gave this one full access; an agent may change the rest of it, and lower it.
    stored = {
      agentId: 'claude',
      agentArgs: '--dangerously-skip-permissions --model opus',
      launchPreferences: { model: 'opus' }
    }
    await expectStarted('automation.update', edit({ prompt: 'Check again', enabled: true }))
    await expectStarted('automation.update', edit({ extraAgentArgs: '--model sonnet' }))
    await expectStarted('automation.update', edit(pick('ask')))
    stored = { agentId: 'claude', launchPreferences: { permissionMode: 'full-access' } }
    await expectStarted(
      'automation.update',
      edit({ launchSetupPatch: { choices: { model: 'opus' } } })
    )
    await expectStarted('automation.update', edit({ agentId: 'codex' }))
    stored = { agentId: 'claude', extraAgentArgs: '--effort high' }
    await expectStarted(
      'automation.update',
      edit({ agentId: 'codex', extraAgentArgs: '--model gpt-5' })
    )
  })

  it("inherits a person's settings even where they name two modes", async () => {
    const surface = { launchSetupPatch: { surface: 'terminal' } }
    for (const agentDefaultArgs of [{ claude: '--allowedTools Bash' }, { claude: '--verbose' }]) {
      settings = {
        agentPermissionDefault: 'full-access',
        agentDefaultArgs,
        agentCmdOverrides: { claude: 'claude --dangerously-skip-permissions' }
      }
      await expectStarted('automation.create', { ...create, ...surface })
      await expectStarted('automation.update', edit(surface))
    }
  })

  it('leaves a person every choice', async () => {
    await expectStarted('automation.create', { ...create, ...pick('full-access') }, person)
    await expectStarted('automation.update', edit(pick('full-access')), person)
  })
})

describe('an agent changing what later launches use', () => {
  const recipe = { agentId: 'claude', surface: 'terminal', agentArgs: '--permission-mode auto' }
  const repoUpdate = (updates: object) => ({ repo: 'id:r1', updates })
  const actions = repoUpdate({ sourceControlAi: { actionOverrides: { fixChecks: recipe } } })
  const raised: [string, Record<string, unknown>][] = [
    ['settings.mutateAgentLaunch', { type: 'permissions', mode: 'manual' }],
    ['settings.mutateAgentLaunch', { type: 'permission', choice: 'own' }],
    ['settings.update', { nativeChatPermissionMode: 'full-access' }],
    ['settings.update', { agentDefaultArgs: { claude: '--permission-mode auto' } }],
    ['settings.update', { agentDefaultEnv: { claude: { A: 'b' } } }],
    ['repo.update', actions],
    // Clearing them drops what a person set there.
    ['repo.update', repoUpdate({ sourceControlAi: null })]
  ]
  it.each(raised)('%s refuses %j, which a person may do', async (method, params) => {
    await expectRefused(method, params)
    await expectStarted(method, params, person)
  })

  it('may still choose Ask and change other fields of a project', async () => {
    await expectStarted('settings.mutateAgentLaunch', { type: 'permission', choice: 'ask' })
    await expectStarted('settings.update', { nativeChatPermissionMode: 'ask' })
    await expectStarted('repo.update', repoUpdate({ externalWorktreeVisibility: 'show' }))
  })
})
