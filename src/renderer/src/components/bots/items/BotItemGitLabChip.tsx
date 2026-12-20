import { useContext, useMemo } from 'react'
import { ForgeStateIcon } from '@/components/forge-state/ForgeState'
import { getStateLabel } from '@/components/github/work-item-state-presentation'
import { NativeChatLinkPeek } from '@/components/native-chat/links/previews/NativeChatLinkPeek'
import { useGitLabPeekLookup } from '@/components/native-chat/links/previews/native-chat-gitlab-link-preview'
import { NativeChatLinkPeekContext } from '@/components/native-chat/links/previews/native-chat-link-peek-context'
import { useLiveForgeItem } from '@/components/native-chat/links/references/use-live-forge-item'
import { useTranslate } from '@/i18n/use-translate'
import { parseGitLabIssueOrMRLink } from '../../../../../shared/new-workspace/gitlab-links'
import { BotItemChipButton } from './links/BotItemChipButton'
import { useOpenWeb } from './links/BotItemLinks'

/** A GitLab issue or merge request chip, in the state GitLab gives it; grey until that is read. */
export function BotItemGitLabChip({
  url,
  title,
  visible
}: {
  url: string
  /** What the item calls the link, until GitLab answers. */
  title: string
  visible: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const link = useMemo(() => parseGitLabIssueOrMRLink(url), [url])
  const openWeb = useOpenWeb()
  const { githubRoutingAuthorityKey } = useContext(NativeChatLinkPeekContext)
  const { item, isStateConfirmed } = useLiveForgeItem(
    useGitLabPeekLookup(githubRoutingAuthorityKey, link),
    visible
  )
  const shown =
    item && isStateConfirmed
      ? item
      : { type: link?.type === 'mr' ? ('pr' as const) : ('issue' as const), state: null }
  return (
    <NativeChatLinkPeek href={url} side="bottom">
      <BotItemChipButton
        icon={<ForgeStateIcon forge="gitlab" item={shown} />}
        label={item?.title ?? title}
        suffix={item ? `${link?.type === 'mr' ? '!' : '#'}${item.number}` : null}
        tip={[item && isStateConfirmed ? getStateLabel(item, t) : null, link?.slug.path]
          .filter(Boolean)
          .join(' · ')}
        tooltip={false}
        onClick={(event) => openWeb(url, event)}
      />
    </NativeChatLinkPeek>
  )
}
