import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { resolveAgentMessageSenderTarget } from '@/lib/agent-session/senders/native-chat-agent-message-sender-target'
import { openDesktopStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { targetBotLinkItemAndTell } from '@/lib/agent-session/open/bot-link-item-outcome'
import { useAppStore } from '@/store'
import type { AgentMessageSender } from '../../../../../../shared/agent-session/journal/agent-session-message-source'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

function sayMessageGone(): void {
  toast.info(
    translate(
      'components.native-chat.reference.messageGone',
      'That message is no longer in this chat.'
    )
  )
}

/** Opens a chat on the linking chat's host at one of its messages, and says when that message is gone. */
export async function openChatAtMessage(
  sender: AgentMessageSender,
  messageId: string,
  chatWorktreeId: string | null,
  target: RuntimeClientTarget | undefined,
  name: string | null
): Promise<void> {
  const found = resolveAgentMessageSenderTarget(
    useAppStore.getState(),
    sender,
    chatWorktreeId,
    target,
    undefined
  )
  const located = found.kind === 'located' ? found.location : null
  if (located?.sessionId) {
    // The path plugins use, which also reaches a chat another window holds.
    const { openPluginChat } = await import('@/components/plugins/view/plugin-view-chat-open')
    const reply = await openPluginChat({
      kind: 'open-chat',
      requestId: 'chat-link',
      workspaceId: located.worktreeId,
      sessionId: located.sessionId,
      messageId,
      // The person's own click, so a WSL host's chat may open.
      wslHosts:
        target?.kind === 'environment'
          ? [{ environmentId: target.environmentId, running: true }]
          : null
    })
    if (reply.ok && 'message' in reply && reply.message === 'not_found') {
      sayMessageGone()
    }
    return
  }
  const opened = await openDesktopStructuredSession(
    { kind: 'sender', party: sender.party, messageIds: [], displayName: name ?? undefined },
    {
      target,
      retry: () => openChatAtMessage(sender, messageId, chatWorktreeId, target, name)
    }
  )
  if (opened.kind === 'opened') {
    targetBotLinkItemAndTell(opened.target.sessionId, messageId, (outcome) => {
      if (outcome === 'not_found') {
        sayMessageGone()
      }
    })
  }
}
