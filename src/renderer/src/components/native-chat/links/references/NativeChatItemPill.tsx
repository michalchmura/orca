import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { ListTodo } from 'lucide-react'
import { AgentQuestionIcon } from '@/components/agent/status/AgentQuestionIcon'
import { BotAvatar } from '@/components/bots/avatars/BotAvatar'
import { BotItemStatusIcon } from '@/components/bots/items/status/BotItemStatusIcon'
import { botItemStatusName } from '@/components/bots/items/status/bot-item-status-name'
import { useSectionOnScreen } from '@/components/right-sidebar/source-control/panel/section-viewport-presence'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { botRefKey, callBotRpc, type BotRef } from '@/lib/bot-hosts'
import { formatBotItemNumber, type BotItem } from '#shared/bots/items/bot-items'
import { useBotItemLiveRead } from '../../bot-items/bot-item-live-read'
import { createHoverPreviewCache } from '../previews/native-chat-hover-preview-cache'
import { isPointerText } from './native-chat-link-text'
import { loadBackgroundReference } from './native-chat-reference-load'
import { BOT_ITEM_STATE_TONE } from './orca-reference-state-tone'
import { NativeChatReferencePill } from './NativeChatReferencePill'
import { OrcaReferenceCard, OrcaReferenceLink } from './OrcaReferenceLink'

const items = createHoverPreviewCache<BotItem>({ freshMs: 60_000, maxEntries: 200 })

/** The item by its number, read once on screen, then as fresh as the chat's other item chips. */
function useNumberedItem(home: BotRef | null, number: number, load: boolean): BotItem | null {
  const hostId = home?.hostId
  const id = home?.id
  const lookup = useMemo(() => {
    if (!hostId || !id) {
      return null
    }
    const bot = { hostId, id }
    const key = `item:${botRefKey(bot)}#${number}`
    return {
      key,
      subscribe: (listener: () => void) => items.subscribe(key, listener),
      load: () =>
        items.load(key, async () => {
          const shown = await callBotRpc<'bots.items.owner.show', { item: BotItem }>(
            bot,
            'bots.items.owner.show',
            {
              item: String(number),
              newest: true
            }
          )
          return shown.item
        })
    }
  }, [hostId, id, number])
  const found = useSyncExternalStore(lookup?.subscribe ?? subscribeNothing, () =>
    lookup ? items.read(lookup.key) : null
  )
  useEffect(() => {
    if (!lookup || !load || found) {
      return
    }
    const controller = new AbortController()
    void loadBackgroundReference(lookup.key, lookup.load, controller.signal)
    return () => controller.abort()
  }, [lookup, load, found])
  const live = useBotItemLiveRead(
    found && hostId && load ? { hostId, id: found.owner.botId } : null,
    found?.uid ?? ''
  )
  return live ?? found
}

const subscribeNothing = (): (() => void) => () => {}

/** A link to a piece of a bot's tracked work, or to one comment on it. */
export function NativeChatItemPill({
  home,
  number,
  isComment,
  text,
  onOpen
}: {
  home: BotRef | null
  number: number
  isComment: boolean
  text: string
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [ref, isOnScreen] = useSectionOnScreen('viewport')
  const item = useNumberedItem(home, number, isOnScreen)
  const bots = useBots(useBotsEnabled())
  const bot = bots.find(
    (entry) => entry.hostId === home?.hostId && entry.id === (item?.owner.botId ?? home?.id)
  )
  const icon = bot ? (
    <BotAvatar bot={bot} className="inline-flex size-full rounded-[0.2em] border-0 text-3xs" />
  ) : (
    <ListTodo className="size-full text-muted-foreground" />
  )
  // Not the item list's plain dot, which an idle bot's pill has too, in another color.
  const state =
    item?.status === 'needs_you' ? (
      <AgentQuestionIcon className="size-3 text-agent-question" />
    ) : (
      <BotItemStatusIcon status={item?.status ?? 'planned'} />
    )
  const stateLabel = item && botItemStatusName(item.status, t)
  const reference = formatBotItemNumber(number)
  const isPointer = text.trim().startsWith('orca://') || isPointerText(text)
  return (
    <OrcaReferenceLink
      onOpen={onOpen}
      card={
        <OrcaReferenceCard
          icon={icon}
          title={
            item?.title ??
            t('components.native-chat.reference.item', 'Item {{number}}', { number: reference })
          }
          subtitle={[bot?.name ?? item?.owner.name, reference].filter(Boolean).join(' · ')}
          state={state}
          stateLabel={stateLabel}
          detail={item ? (item.wait?.text ?? item.description) : null}
          meta={[
            isComment
              ? t('components.native-chat.reference.opensComment', 'Opens the item at this comment')
              : null,
            item
              ? t('components.native-chat.githubPeek.updated', 'updated {{time}}', {
                  time: formatUiRelativeTimeFromDate(
                    new Date(item.lastActivityAt).toISOString(),
                    undefined,
                    intlLocale
                  )
                })
              : null
          ]
            .filter(Boolean)
            .join(' · ')}
        />
      }
    >
      <NativeChatReferencePill
        ref={ref}
        icon={state}
        face={bot ? icon : undefined}
        reference={reference}
        title={isPointer ? item?.title : text}
        state={
          item && stateLabel ? { label: stateLabel, tone: BOT_ITEM_STATE_TONE[item.status] } : null
        }
        source={text}
      />
    </OrcaReferenceLink>
  )
}
