import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { agentArgsSetPermission } from '../../../../shared/agent-launch/permissions/agent-permission-args'
import {
  isAgentPermissionChoice,
  resolveAgentPermission
} from '../../../../shared/agent-launch/permissions/tui-agent-permission-choice'
import { automationCanonicalLaunchSetup } from '../../../../shared/automations/launch/automation-canonical-launch-setup'
import { automationArgumentChoices } from '../../../../shared/automations/launch/automation-launch-choices'
import type { Automation } from '../../../../shared/automations/automation-definition'
import { applyAutomationLaunchSetupPatch } from '../../../../shared/automations/launch/automation-launch-setup'
import type {
  AutomationLaunchSetup,
  AutomationLaunchSetupPatch
} from '../../../../shared/automations/launch/automation-launch-types'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { RpcContext } from '../core'
import { requirePersonToWiden, widensPermission } from './permission-widening-gate'
import { isPersonRpcCaller } from './rpc-caller-identity'

/** A custom agent's id, too: its launch flags are its own, so only its mode is judged. */
type LaunchAgent = Automation['agentId']

type Caller = Pick<RpcContext, 'caller' | 'plugin' | 'runtime'>
type LaunchSettings = Partial<
  Pick<
    GlobalSettings,
    'agentPermissionDefault' | 'agentPermissionOverrides' | 'agentDefaultArgs' | 'agentCmdOverrides'
  >
>

/** The mode an agent's arguments set; permission flags that name no mode count as the narrowest. */
function argumentsMode(agent: LaunchAgent, args: string | null | undefined): string | undefined {
  return isTuiAgent(agent) && agentArgsSetPermission(agent, args)
    ? (automationArgumentChoices(agent, args ?? '').sourceChoices.permissionMode ?? 'ask')
    : undefined
}

/** What a person set for this agent's new launches: the choice, and flags in its arguments or command. */
function modesFromSettings(agent: LaunchAgent, settings: LaunchSettings): string[] {
  if (!isTuiAgent(agent)) {
    return [settings.agentPermissionDefault ?? 'own']
  }
  return [
    resolveAgentPermission(agent, settings).choice,
    argumentsMode(agent, settings.agentDefaultArgs?.[agent]),
    argumentsMode(agent, settings.agentCmdOverrides?.[agent])
  ].filter((mode) => mode !== undefined)
}

const widensAny = (from: readonly string[], to: readonly string[]): boolean =>
  from.some((before) => to.some((after) => widensPermission(before, after)))

/** A mode named under either key a launch reads. */
function pickedModes(options: Readonly<{ permissionMode?: string; mode?: string }> | undefined) {
  return [
    options?.permissionMode,
    isAgentPermissionChoice(options?.mode) ? options.mode : undefined
  ].filter((mode) => mode !== undefined)
}

type LaunchOptions = Parameters<typeof pickedModes>[0]

/** What a workspace create says about the agent it starts. */
type StartupFields = {
  startupAgent?: TuiAgent
  createdWithAgent?: TuiAgent
  startupAgentArgs?: string | null
  startupSessionOptions?: LaunchOptions
  startupLaunchPreferences?: LaunchOptions
}

/** A program starts an agent with the access a person set for it, or less. */
export function requirePersonToWidenLaunch(
  ctx: Caller,
  launch: {
    /** None: the workspace's default agent, which only its launch works out. */
    agents: readonly TuiAgent[]
    agentArgs?: string | null
    options: readonly LaunchOptions[]
  }
): void {
  const picked = launch.options.flatMap(pickedModes)
  if (isPersonRpcCaller(ctx) || (launch.agentArgs === undefined && picked.length === 0)) {
    return
  }
  // Arguments replace the person's own and can carry a permission flag.
  requirePersonToWiden(ctx, launch.agentArgs !== undefined)
  const settings = ctx.runtime.parts.host.requireStore().getSettings()
  const allowed = launch.agents.flatMap((agent) => modesFromSettings(agent, settings))
  requirePersonToWiden(ctx, widensAny(allowed.length > 0 ? allowed : ['ask'], picked))
}

/** The same for the agent a workspace create starts; `agent` is the one an agent.launch names. */
export function requirePersonToWidenStartup(
  ctx: Caller,
  create: StartupFields,
  agent?: TuiAgent
): void {
  requirePersonToWidenLaunch(ctx, {
    agents: [agent, create.startupAgent, create.createdWithAgent].filter(
      (named) => named !== undefined
    ),
    agentArgs: create.startupAgentArgs,
    options: [create.startupSessionOptions, create.startupLaunchPreferences]
  })
}

/** The modes an automation's own setup names, the one its runs use first. */
function savedModes(agent: LaunchAgent, setup: AutomationLaunchSetup | undefined): string[] {
  const preferences = setup?.launchPreferences
  return [
    argumentsMode(agent, setup?.agentArgs),
    ...pickedModes({
      permissionMode: preferences?.permissionMode,
      mode: preferences?.options?.mode ?? undefined
    })
  ].filter((mode) => mode !== undefined)
}

/** A program saves an automation with the access a person set for it, or less. */
export function requirePersonToWidenAutomation(
  ctx: Caller,
  input: {
    agentId?: LaunchAgent
    extraAgentArgs?: string
    launchSetupPatch?: AutomationLaunchSetupPatch
  },
  current?: AutomationLaunchSetup & { agentId: LaunchAgent; launchSetup?: AutomationLaunchSetup }
): void {
  const patch = input.launchSetupPatch
  const agent = input.agentId ?? current?.agentId
  if (isPersonRpcCaller(ctx) || !agent || (!patch && (!current || agent === current.agentId))) {
    return
  }
  const before = current && automationCanonicalLaunchSetup(current)
  requirePersonToWiden(
    ctx,
    (patch?.arguments !== undefined && patch.arguments.kind !== 'legacy-extras') ||
      patch?.sources?.arguments !== undefined ||
      (patch?.copy !== undefined && patch.copy.agentArgs !== before?.agentArgs)
  )
  const after = applyAutomationLaunchSetupPatch(
    {
      agentId: agent,
      ...(input.extraAgentArgs !== undefined ? { extraAgentArgs: input.extraAgentArgs } : {}),
      ...(patch ? { launchSetupPatch: patch } : {})
    },
    current
  )
  const saved = current && savedModes(current.agentId, before)[0]
  const next = savedModes(agent, after)
  if (saved === undefined && next.length === 0) {
    return
  }
  const settings = modesFromSettings(agent, ctx.runtime.parts.host.requireStore().getSettings())
  requirePersonToWiden(
    ctx,
    widensAny(saved === undefined ? settings : [saved], next.length > 0 ? next : settings)
  )
}
