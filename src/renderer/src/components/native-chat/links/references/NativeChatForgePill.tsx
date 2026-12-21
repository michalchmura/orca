import { useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { ForgeStateIcon } from '@/components/forge-state/ForgeState'
import {
  forgeStatePresentation,
  type Forge
} from '@/components/forge-state/forge-state-presentation'
import { getStateLabel } from '@/components/github/work-item-state-presentation'
import { useSectionOnScreen } from '@/components/right-sidebar/source-control/panel/section-viewport-presence'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  getRepoSlugCacheVersion,
  subscribeRepoSlugCache
} from '@/lib/workspace/catalog/repo-slug-cache'
import { parseGitHubIssueOrPRLink } from '../../../../../../shared/github/repositories/links'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'
import { parseGitLabIssueOrMRLink } from '../../../../../../shared/new-workspace/gitlab-links'
import { NativeChatMarkdownCodeBlockContext } from '../../markdown/native-chat-markdown-code-block-context'
import {
  githubPeekTarget,
  useGitHubPeekLookup,
  type PeekLookup
} from '../previews/NativeChatGitHubLinkPeek'
import { NativeChatGitHubPeekChecksStatus } from '../previews/NativeChatGitHubPeekChecksStatus'
import { useGitLabPeekLookup, type GitLabLink } from '../previews/native-chat-gitlab-link-preview'
import { readGitHubPreviewRouteRepo } from '../previews/native-chat-github-route-repo'
import { NativeChatLinkPeekContext } from '../previews/native-chat-link-peek-context'
import { isPointerText, linkText } from './native-chat-link-text'
import { NativeChatReferencePill } from './NativeChatReferencePill'
import { useLiveForgeItem } from './use-live-forge-item'

const FORGE_PATH = /\/(?:issues|pull|work_items|merge_requests)\/(?:incident\/)?\d/i

type PillProps = {
  href: string
  text: string
  /** A bare `#12` or `!12`: it stays a plain link until its project has confirmed it exists. */
  isBare: boolean
  children: ReactNode
}

/** A GitHub or GitLab issue, pull request or merge request link as a pill; any other link's words as
 *  they are. */
export function ForgeLinkLabel({
  href,
  node,
  isPill,
  'data-written-link': writtenLink,
  words
}: {
  href?: string
  node?: Parameters<typeof linkText>[0]
  isPill: boolean
  /** Set on links the writer made; Orca made the others from bare references. */
  'data-written-link'?: string
  words: ReactNode
}): ReactNode {
  const text = linkText(node)
  const isForgePath = isPill && FORGE_PATH.test(href ?? '')
  const gitlab = useMemo(
    () => (isForgePath && href ? parseGitLabIssueOrMRLink(href) : null),
    [isForgePath, href]
  )
  if (!isForgePath || !href || !text.trim()) {
    return words
  }
  return gitlab ? (
    <GitLabPill link={gitlab} text={text} isBare={writtenLink === undefined}>
      {words}
    </GitLabPill>
  ) : (
    <GitHubPill href={href} text={text} isBare={writtenLink === undefined}>
      {words}
    </GitHubPill>
  )
}

function GitHubPill({ href, ...shown }: PillProps): ReactNode {
  const peek = useContext(NativeChatLinkPeekContext)
  const link = useMemo(() => parseGitHubIssueOrPRLink(href), [href])
  const target = useMemo(() => githubPeekTarget(peek, href), [peek, href])
  // Another forge can use the same path, so any other host must be one a repo here has on GitHub.
  const isDotCom = link?.slug.host === 'github.com'
  const repos = useAppStoreKey('repos')
  // A repo's GitHub host is known once its slug resolves, which changes the cache, not `repos`.
  const slugCacheVersion = useSyncExternalStore(subscribeRepoSlugCache, getRepoSlugCacheVersion)
  const isKnownHost = useMemo(
    () =>
      isDotCom ||
      target?.source.kind === 'repo' ||
      (target?.source.kind === 'routed' &&
        slugCacheVersion >= 0 &&
        readGitHubPreviewRouteRepo(repos, target.source.authorityKey, target.link) !== null),
    [isDotCom, target, repos, slugCacheVersion]
  )
  const lookup = useGitHubPeekLookup(
    isKnownHost ? (target?.source ?? null) : null,
    target?.link ?? null
  )
  if (!link || !isKnownHost) {
    return shown.children
  }
  return (
    <ForgePill
      {...shown}
      forge="github"
      type={link.type}
      lookup={lookup}
      project={target?.ownRepo ? null : link.slug.repo}
      reference={`#${link.number}`}
    />
  )
}

function GitLabPill({ link, ...shown }: Omit<PillProps, 'href'> & { link: GitLabLink }): ReactNode {
  const { githubRoutingAuthorityKey, gitlabProjectPath, botGitlabProjectPath } =
    useContext(NativeChatLinkPeekContext)
  const { host, path } = link.slug
  const ownPath = (gitlabProjectPath ?? botGitlabProjectPath)?.toLowerCase()
  const isOwn = host === 'gitlab.com' && path.toLowerCase() === ownPath
  const lookup = useGitLabPeekLookup(githubRoutingAuthorityKey, link)
  // Any server can use GitLab's paths: only gitlab.com and servers this host's projects use count.
  if (!lookup && host.toLowerCase() !== 'gitlab.com') {
    return shown.children
  }
  return (
    <ForgePill
      {...shown}
      forge="gitlab"
      type={link.type === 'mr' ? 'pr' : 'issue'}
      lookup={lookup}
      project={isOwn ? null : (path.split('/').at(-1) ?? path)}
      reference={`${link.type === 'mr' ? '!' : '#'}${link.number}`}
    />
  )
}

function ForgePill({
  forge,
  type,
  lookup,
  project,
  reference,
  text,
  isBare,
  children
}: Omit<PillProps, 'href'> & {
  forge: Forge
  /** What the address says it is; GitHub also serves a pull request under `/issues/`. */
  type: GitHubWorkItem['type']
  lookup: PeekLookup | null
  project: string | null
  reference: string
}): ReactNode {
  const t = useTranslate()
  const [ref, isOnScreen] = useSectionOnScreen('viewport')
  // A link still being written names other numbers on its way to the last one.
  const { growing } = useContext(NativeChatMarkdownCodeBlockContext)
  const { item, isStateConfirmed } = useLiveForgeItem(lookup, isOnScreen && !growing)
  if (isBare && !item) {
    return <span ref={ref}>{children}</span>
  }
  const known = isStateConfirmed ? item : null
  const shown = known ?? { type: item?.type ?? type, state: null }
  return (
    <NativeChatReferencePill
      ref={ref}
      icon={<ForgeStateIcon forge={forge} item={shown} className="size-full" />}
      project={project}
      reference={reference}
      title={isPointerText(text) ? item?.title : text}
      state={
        known && { label: getStateLabel(known, t), tone: forgeStatePresentation(forge, known).tone }
      }
      mark={known && <NativeChatGitHubPeekChecksStatus item={known} glyph={forge} />}
      source={text}
    />
  )
}
