import type { AgentLaunchSettingsMutation } from '../../../../shared/agent-launch/choices/agent-launch-settings'
import { InvalidArgumentError, type RpcContext } from '../core'
import { isPersonRpcCaller } from './rpc-caller-identity'

export const PERMISSION_WIDENING_NEEDS_PERSON =
  "Only a person can give agents more access, from Orca's window, a paired phone or desktop, or the browser page. Nothing was changed. Lowering it to Ask works from anywhere."

// 'own' runs on the agent's own settings, which may skip every prompt; an unknown value counts as widest.
const BREADTH: Readonly<Record<string, number>> = {
  ask: 0,
  manual: 0,
  'accept-edits': 1,
  auto: 2,
  'full-access': 3,
  yolo: 3,
  own: 3
}

function breadth(mode: string | null | undefined, unset: number): number {
  return mode === null || mode === undefined ? unset : (BREADTH[mode] ?? 3)
}

/** Whether moving from `from` to `to` lets an agent act with fewer prompts. Unset `from` runs as Ask.
 *  An agent's own settings may ask for everything, so only Ask is surely less. */
export function widensPermission(
  from: string | null | undefined,
  to: string | null | undefined
): boolean {
  return from === 'own' && to !== 'own' ? breadth(to, 0) > 0 : breadth(to, 0) > breadth(from, 0)
}

/** Judged by the transport's identity alone, as answering a prompt is: programs may only narrow. */
export function requirePersonToWiden(
  ctx: Pick<RpcContext, 'caller' | 'plugin'>,
  widens: boolean
): void {
  if (widens && !isPersonRpcCaller(ctx)) {
    throw new InvalidArgumentError(PERMISSION_WIDENING_NEEDS_PERSON)
  }
}

/** Programs may set Ask or leave permissions alone; a launch's arguments, command or environment can
 *  carry a permission flag, so only a person edits those. */
export function agentLaunchMutationMayWiden(mutation: AgentLaunchSettingsMutation): boolean {
  switch (mutation.type) {
    // seed-permission applies only while the host is still at the product default, the widest choice.
    case 'default':
    case 'availability':
    case 'seed-permission':
      return false
    case 'permission':
      return mutation.choice !== 'ask'
    // Its 'manual' is the agent's own settings, not Ask.
    case 'permissions':
    case 'command':
    case 'arguments':
    case 'user-arguments':
    case 'launch-choices':
    case 'environment-set':
    case 'environment-remove':
      return true
  }
}

/** The new-chat default, and terminal arguments or environment that can carry a permission flag. */
export function settingsUpdateMayWiden(
  update: {
    agentDefaultArgs?: unknown
    agentDefaultEnv?: unknown
    nativeChatPermissionMode?: string
  },
  runtime: Pick<RpcContext['runtime'], 'parts'>
): boolean {
  return (
    update.agentDefaultArgs !== undefined ||
    update.agentDefaultEnv !== undefined ||
    (update.nativeChatPermissionMode !== undefined &&
      widensPermission(
        runtime.parts.host.requireStore().getSettings().agentPermissionDefault,
        update.nativeChatPermissionMode
      ))
  )
}
