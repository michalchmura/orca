import { useContext, useMemo } from 'react'
import type { CommentMarkdownExtension } from '@/components/comment-markdown/CommentMarkdown'
import {
  linkBareForgeReferences,
  mentionedForgeAddresses
} from '../../../../../shared/native-chat/references/bare-forge-references'
import { nativeChatLinksBareGitHubReferences } from '../../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { NativeChatLinkPeekContext } from '../links/previews/native-chat-link-peek-context'
import { useAccessibleRepoForges } from './use-accessible-repo-forges'

/** On links the writer made, so one Orca makes of a bare `#12` can be told apart. */
const WRITTEN_LINK_PROPERTY = 'dataWrittenLink'

type MarkdownNode = {
  type: string
  value?: string
  url?: string
  data?: { hProperties?: Record<string, string> }
  children?: MarkdownNode[]
}

function markWrittenLinks(node: MarkdownNode): void {
  for (const child of node.children ?? []) {
    if ((child.type === 'link' || child.type === 'linkReference') && !child.data) {
      child.data = { hProperties: { [WRITTEN_LINK_PROPERTY]: '' } }
    }
    markWrittenLinks(child)
  }
}

/** Adds links for a document's bare `#12` and `!12` where their project is certain. The result stays the
 *  same object while nothing changes, since a new one remounts the message. Text that still grows waits:
 *  the address that settles a number may be yet to come. */
export function useBareForgeReferences(
  extension: CommentMarkdownExtension,
  content: string,
  variant: 'compact' | 'document' | undefined,
  isGrowing: boolean
): CommentMarkdownExtension {
  const {
    gitlabProjectPath = null,
    isFolderChat = false,
    botGitlabProjectPath = null
  } = useContext(NativeChatLinkPeekContext)
  const isDocument = variant === 'document'
  const linksBare = useAppStoreKey('settings', nativeChatLinksBareGitHubReferences)
  const accessible = useAccessibleRepoForges(isDocument && isFolderChat)
  // Only a project the owner's glab account reaches.
  const mergeRequestProjectPath =
    botGitlabProjectPath && accessible.get(botGitlabProjectPath.toLowerCase()) === 'gitlab'
      ? botGitlabProjectPath
      : null
  const mentions = useMemo(
    () => (isDocument && !isGrowing ? JSON.stringify([...mentionedForgeAddresses(content)]) : '[]'),
    [content, isDocument, isGrowing]
  )
  return useMemo(() => {
    if (!isDocument) {
      return extension
    }
    const entries: [string, string][] = JSON.parse(mentions)
    // Off leaves only `owner/repo#12` linked, as upstream does.
    const targets = {
      mentioned: new Map(linksBare ? entries : []),
      gitlabProjectPath: linksBare ? gitlabProjectPath : null,
      accessible,
      mergeRequestProjectPath: linksBare ? mergeRequestProjectPath : null
    }
    const isCertain =
      targets.mentioned.size > 0 || targets.gitlabProjectPath !== null || accessible.size > 0
    return {
      ...extension,
      sanitizeAttributes: {
        ...extension.sanitizeAttributes,
        a: [...(extension.sanitizeAttributes.a ?? []), WRITTEN_LINK_PROPERTY]
      },
      remarkPlugins: [
        ...extension.remarkPlugins,
        () => markWrittenLinks,
        ...(isCertain ? [() => (tree: MarkdownNode) => linkBareForgeReferences(tree, targets)] : [])
      ]
    }
  }, [
    accessible,
    extension,
    gitlabProjectPath,
    isDocument,
    linksBare,
    mentions,
    mergeRequestProjectPath
  ])
}
