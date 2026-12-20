import { FolderGit2 } from 'lucide-react'
import { toast } from 'sonner'
import { AgentStateDot } from '@/components/agent/status/AgentStateDot'
import { agentStateLabel } from '@/lib/agent-status/presentation/agent-state-label'
import { useBotHostLabel } from '@/components/bots/hosts/use-bot-host-label'
import { useWorktreeActivityStatus } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-status'
import { useTranslate } from '@/i18n/use-translate'
import { activateAndRevealWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useWorktreeById } from '@/store/workspaces/selection/use-selected-worktree'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { useNativeChatVisualOwner } from '../../../../lib/agent-session/tab-identity/native-chat-visual-owner'
import { AGENT_STATE_TONE } from './orca-reference-state-tone'
import { NativeChatReferencePill } from './NativeChatReferencePill'
import { OrcaReferenceCard, OrcaReferenceLink } from './OrcaReferenceLink'

/** A workspace on the linking chat's host, drawn from what this window already shows of it. */
export function NativeChatWorkspacePill({
  workspaceId,
  text
}: {
  workspaceId: string
  text: string
}): React.JSX.Element {
  const t = useTranslate()
  const owner = useNativeChatVisualOwner()
  const hostId = owner ? getRuntimeTargetHostId(owner.target) : undefined
  const workspace = useWorktreeById(workspaceId, hostId)
  const activity = useWorktreeActivityStatus(workspaceId)
  const status = workspace ? activity : null
  const hostLabel = useBotHostLabel(hostId ?? LOCAL_EXECUTION_HOST_ID)
  const dot = status === 'active' || status === 'inactive' || !status ? 'idle' : status
  const kind = t('components.native-chat.reference.workspace', 'Workspace')
  const name = workspace?.displayName || kind
  const icon = <FolderGit2 className="size-full text-muted-foreground" />
  const state = <AgentStateDot state={dot} title={null} />
  const stateLabel = status && agentStateLabel(dot, t)
  const open = (): void => {
    const outcome = activateAndRevealWorkspaceWithOutcome(workspaceId, { executionHostId: hostId })
    if ('refused' in outcome && !outcome.refused.failureNotified) {
      toast.error(
        t(
          'components.native-chat.reference.workspaceNotListed',
          'This workspace is no longer in Orca.'
        )
      )
    }
  }
  return (
    <OrcaReferenceLink
      onOpen={open}
      card={
        <OrcaReferenceCard
          icon={icon}
          title={name}
          subtitle={[kind, hostLabel].filter(Boolean).join(' · ')}
          state={state}
          stateLabel={stateLabel}
          detail={
            workspace
              ? workspace.path
              : t(
                  'components.native-chat.reference.workspaceNotListed',
                  'This workspace is no longer in Orca.'
                )
          }
        />
      }
    >
      <NativeChatReferencePill
        icon={state}
        face={icon}
        title={/^(?:worktree|folder):/.test(text.trim()) ? name : text}
        state={stateLabel ? { label: stateLabel, tone: AGENT_STATE_TONE[dot] } : null}
        source={text}
      />
    </OrcaReferenceLink>
  )
}
