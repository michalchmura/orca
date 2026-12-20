import { AgentLaunchSettingsMutation } from '../../../../../shared/rpc-contract/agent-launch/agent-launch-settings-params'
import { defineMethod } from '../../core'
import {
  agentLaunchMutationMayWiden,
  requirePersonToWiden
} from '../../callers/permission-widening-gate'

export const AGENT_LAUNCH_SETTINGS_METHOD = defineMethod({
  name: 'settings.mutateAgentLaunch',
  permission: 'settings-write',
  share: 'not-shared',
  callers: { phone: 'refused', teammate: 'refused' },
  params: AgentLaunchSettingsMutation,
  handler: async (params, context) => {
    requirePersonToWiden(context, agentLaunchMutationMayWiden(params))
    return {
      settings: await context.runtime.parts.commands.clientSettings.mutateAgentLaunch(params)
    }
  }
})
