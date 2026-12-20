import { useCallback, useMemo, type ReactNode } from 'react'
import { MessageSquare } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { AgentStateDot } from '@/components/agent/status/AgentStateDot'
import { agentStateLabel } from '@/lib/agent-status/presentation/agent-state-label'
import { BotAvatar } from '@/components/bots/avatars/BotAvatar'
import { useBotHostLabel } from '@/components/bots/hosts/use-bot-host-label'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import {
  openAgentMessageSender,
  openOrchestrationDispatch
} from '@/lib/agent-session/open/open-agent-message-sender'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useStructuredChatNaming } from '@/runtime/native-chat/naming/structured-conversation-name'
import type { AppState } from '@/store/types'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { AgentMessageSender } from '../../../../../../shared/agent-session/journal/agent-session-message-source'
import { agentMessagePreviewLine } from '../../../../../../shared/agent-session/view/messages/agent-message-preview-line'
import { formatAgentTypeLabel } from '../../../../../../shared/agent-status/presentation/agent-type-label'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { OrcaReference } from '../../../../../../shared/native-chat/references/orca-reference-links'
import { resolveAgentMessageSenderTarget } from '../../../../lib/agent-session/senders/native-chat-agent-message-sender-target'
import {
  useAgentMessageSenderBot,
  useAgentMessageSenderName
} from '../../../../lib/agent-session/senders/native-chat-agent-message-sender-label'
import { useLeasedSenderSelector } from '../../../../lib/agent-session/senders/native-chat-agent-message-sender-source'
import { useAgentMessageSenderView } from '../../messages/agent-senders/native-chat-agent-message-sender-view'
import { useNativeChatVisualOwner } from '../../../../lib/agent-session/tab-identity/native-chat-visual-owner'
import { openChatAtMessage } from './native-chat-chat-message-open'
import { AGENT_STATE_TONE } from './orca-reference-state-tone'
import { NativeChatReferencePill } from './NativeChatReferencePill'
import { OrcaReferenceCard, OrcaReferenceLink } from './OrcaReferenceLink'

type AgentReference = Extract<OrcaReference, { kind: 'agent' }>

/** An agent or chat on the linking chat's host, drawn from what this window already shows of it: no
 *  request is made until it is opened. */
export function NativeChatAgentPill({
  reference,
  text
}: {
  reference: AgentReference
  text: string
}): React.JSX.Element {
  const t = useTranslate()
  const owner = useNativeChatVisualOwner()
  const activeWorktreeId = useAppStoreKey('activeWorktreeId', (id) => (owner ? null : id))
  const worktreeId = owner?.worktreeId ?? activeWorktreeId
  const target = owner?.target
  const { address, sessionId, messageId } = reference
  const sender = useMemo<AgentMessageSender>(
    () => ({ party: { address, orcaSessionId: sessionId, terminalHandle: null }, name: null }),
    [address, sessionId]
  )
  const name = useAgentMessageSenderName(sender, worktreeId, target)
  const { agentType, dot } = useAgentMessageSenderView(sender, worktreeId, target)
  const bot = useAgentMessageSenderBot(sender, worktreeId, target)
  const fallback = t('components.native-chat.reference.agent', 'Agent')
  // A bot names all its chats, so any but its Home goes by the chat's own title.
  const isSideChat = bot !== null && sessionId !== null && sessionId !== bot.chatSessionId
  const chatTitle = useStructuredChatNaming(
    isSideChat ? bot.hostId : null,
    isSideChat ? sessionId : undefined
  ).name
  const title = (isSideChat && chatTitle) || name || fallback
  const icon = bot ? (
    <BotAvatar bot={bot} className="inline-flex size-full rounded-[0.2em] border-0 text-3xs" />
  ) : (
    <AgentTypeIcon agentType={agentType} size={14} />
  )
  const state = dot ? <AgentStateDot state={dot} title={null} /> : null
  const stateLabel = dot ? agentStateLabel(dot, t) : null
  const open = (): void => {
    if (messageId) {
      void openChatAtMessage(sender, messageId, worktreeId, target, name)
    } else if (sessionId === null) {
      void openOrchestrationDispatch(address, title, target ?? { kind: 'local' })
    } else if (worktreeId) {
      void openAgentMessageSender(
        { kind: 'agent', senders: [sender], orchestration: null },
        sender,
        worktreeId,
        target,
        undefined,
        name
      )
    }
  }
  return (
    <OrcaReferenceLink
      onOpen={open}
      card={
        <AgentCard
          sender={sender}
          worktreeId={worktreeId}
          target={target}
          icon={icon}
          title={title}
          kind={(title !== bot?.name && bot?.name) || formatAgentTypeLabel(agentType, fallback)}
          state={state}
          stateLabel={stateLabel}
          opensMessage={messageId !== undefined}
        />
      }
    >
      <NativeChatReferencePill
        icon={
          messageId ? (
            <MessageSquare className="size-full text-muted-foreground" />
          ) : (
            (state ?? <AgentStateDot state="idle" title={null} />)
          )
        }
        face={icon}
        title={text.trim() === address ? title : text}
        state={
          messageId || !dot || !stateLabel
            ? null
            : { label: stateLabel, tone: AGENT_STATE_TONE[dot] }
        }
        source={text}
      />
    </OrcaReferenceLink>
  )
}

/** Reads the agent's row only while the card is open. */
function AgentCard({
  sender,
  worktreeId,
  target,
  kind,
  opensMessage,
  ...card
}: {
  sender: AgentMessageSender
  worktreeId: string | null
  target: Parameters<typeof resolveAgentMessageSenderTarget>[3]
  icon: ReactNode
  title: string
  kind: string
  state: ReactNode
  stateLabel: string | null
  opensMessage: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const hostLabel = useBotHostLabel(
    target ? getRuntimeTargetHostId(target) : LOCAL_EXECUTION_HOST_ID
  )
  const locate = useCallback(
    (state: AppState) => {
      const found = resolveAgentMessageSenderTarget(state, sender, worktreeId, target, undefined)
      return 'location' in found ? found.location : undefined
    },
    [sender, worktreeId, target]
  )
  const row = useLeasedSenderSelector(
    locate,
    useCallback(
      (state: AppState) => {
        const location = locate(state)
        return location && state.agentStatusByPaneKey.get(location.paneKey)
      },
      [locate]
    )
  )
  const meta = [
    opensMessage
      ? t('components.native-chat.reference.opensMessage', 'Opens the chat at this message')
      : null,
    row
      ? t('components.native-chat.githubPeek.updated', 'updated {{time}}', {
          time: formatUiRelativeTimeFromDate(
            new Date(row.updatedAt).toISOString(),
            undefined,
            intlLocale
          )
        })
      : null
  ]
  return (
    <OrcaReferenceCard
      {...card}
      subtitle={[kind, hostLabel].filter(Boolean).join(' · ')}
      detail={agentMessagePreviewLine(row?.lastAssistantMessage || row?.prompt || '').line}
      meta={meta.filter(Boolean).join(' · ')}
    />
  )
}
