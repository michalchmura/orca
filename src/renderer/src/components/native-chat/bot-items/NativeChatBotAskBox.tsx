// The owner's own answer to an ask, typed on its chat row: the item's comment box, with its editor,
// attachments and uploads, over a draft that belongs to this ask alone.
import { useLayoutEffect, useMemo, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { BotItemCommentBox } from '@/components/bots/items/comments/BotItemCommentBox'
import {
  isBotItemAskDraftAsSent,
  markBotItemAskDraftSent,
  unmarkBotItemAskDraftSent
} from '@/components/bots/items/comments/bot-item-comment-draft'
import { useBotItemViewFileContext } from '@/components/bots/items/links/bot-item-link-context'
import { useBotItemCommentAttachments } from '@/components/bots/items/comments/use-bot-item-comment-attachments'
import { useBotItemPendingComments } from '@/components/bots/items/comments/use-bot-item-pending-comments'
import { NativeChatComposerEditorOwner } from '../composer/editor/native-chat-composer-editor-owner'
import { updateNativeChatComposerDraft } from '../../../store/native-chat/drafts/native-chat-composer-draft-store'
import type { Bot } from '../../../../../shared/bot-types'
import { botItemLoneCommentOverLimit } from '#shared/bots/items/bot-item-held-answers'
import { canRetryBotItemPendingComment } from '#shared/bots/items/bot-item-pending-comments'
import type { BotItem } from '#shared/bots/items/bot-items'
import type { BotItemInlineAsk } from './bot-item-inline-ask'
import { askRowButton } from './NativeChatBotAskAnswer'
import { useIsBotItemLiveReadFresh } from './bot-item-live-read'

export function NativeChatBotAskBox({
  bot,
  item,
  scopeKey,
  ask
}: {
  bot: Bot
  item: BotItem
  /** The ask's own draft. */
  scopeKey: string
  /** Null once the ask ended: the draft stays to read or copy, and can't be sent. */
  ask: BotItemInlineAsk | null
}): React.JSX.Element {
  const t = useTranslate()
  const runtimeContext = useBotItemViewFileContext(bot)?.runtimeContext
  const attachTo = useMemo(
    () =>
      runtimeContext?.worktreeId
        ? {
            worktreeId: runtimeContext.worktreeId,
            runtimeEnvironmentId: runtimeTargetEnvironmentId(runtimeContext.target)
          }
        : null,
    [runtimeContext]
  )
  const { session, blocked, hostNotice } = useBotItemCommentAttachments(bot, item, attachTo)
  const pending = useBotItemPendingComments(
    bot,
    item.uid,
    null,
    session && { ...session, worktreeId: attachTo?.worktreeId },
    scopeKey
  )
  const entry = (ask && pending.shown.find((sent) => sent.origin === ask.askId)) ?? null
  const sending = entry !== null && !entry.failed
  const held = !useIsBotItemLiveReadFresh(bot, item.uid)
  const field = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // `inert` drops the keyboard from the box.
    if (sending && field.current?.contains(document.activeElement)) {
      askRowButton(field.current)?.focus({ preventScroll: true })
    }
  }, [sending])
  const onSend: Parameters<typeof BotItemCommentBox>[0]['onSend'] = (text, paths, _, skills) => {
    const over = botItemLoneCommentOverLimit(text, paths, skills)
    if (over || !ask || held) {
      return over
    }
    if (entry) {
      // The same answer again keeps its request id, so a host that had stored it doesn't store two.
      if (canRetryBotItemPendingComment(entry) && isBotItemAskDraftAsSent(scopeKey)) {
        pending.retry(entry.event.id)
        return null
      }
      unmarkBotItemAskDraftSent(scopeKey)
      pending.discard(entry.event.id)
    }
    markBotItemAskDraftSent(scopeKey)
    const { askId, shape } = ask
    pending.send(text, paths, item.lastEventId, askId, undefined, skills, undefined, {
      askId,
      shape,
      answers: shape.decisions.map(() => text)
    })
    return null
  }
  const placeholder = ask?.replies.length
    ? t('bots.items.ask.ownAnswer', 'Or type your own answer…')
    : t('bots.items.ask.typeAnswer', 'Type your answer…')
  return (
    <div className="flex flex-col gap-1.5">
      {ask ? null : (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-chat-foreground-faint">
          <span role="status">
            {t('bots.items.ask.draftKept', "This question is closed, so this draft can't be sent.")}
          </span>
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            onClick={() =>
              updateNativeChatComposerDraft(scopeKey, { text: '', images: [] }, 'immediate')
            }
          >
            {t('bots.items.activity.discard', 'Discard')}
          </Button>
        </div>
      )}
      <div ref={field} inert={sending} className={cn(sending && 'opacity-60')}>
        {/* A chat pane shares one editor; this box needs its own, or it takes the composer's. */}
        <NativeChatComposerEditorOwner>
          <BotItemCommentBox
            bot={bot}
            item={item}
            attachTo={attachTo}
            hidden={sending || !ask}
            row={{
              scopeKey,
              placeholder,
              submitLabel: t('bots.items.ask.send', 'Send'),
              sendBlocked: sending || !ask || held
            }}
            onSend={onSend}
          />
        </NativeChatComposerEditorOwner>
      </div>
      {ask && blocked && !hostNotice ? (
        <p className="text-xs text-chat-foreground-faint">{blocked}</p>
      ) : null}
    </div>
  )
}
