import { parseGitHubIssueOrPRLink } from '../../github/repositories/links'
import { parseGitLabIssueOrMRLink } from '../../new-workspace/gitlab-links'

type MarkdownNode = {
  type: string
  value?: string
  url?: string
  title?: string | null
  data?: unknown
  children?: MarkdownNode[]
}

/** Where a message's bare references point, as far as that is certain. */
export type BareForgeTargets = {
  /** `#12` or `!12` to the one address in the same message with that number. */
  mentioned: ReadonlyMap<string, string>
  /** The chat's own gitlab.com project. */
  gitlabProjectPath: string | null
  /** In a chat with no project, as a bot's: the forge of each `owner/repo` its owner can reach. */
  accessible?: ReadonlyMap<string, 'github' | 'gitlab'>
  /** In a bot's chat, the gitlab.com project its workspaces check out: only `!12` goes there, as `#12`
   *  there names the bot's items. */
  mergeRequestProjectPath?: string | null
}

/** The github.com and gitlab.com projects the owner's accounts can reach, as `owner/repo`. */
export type AccessibleRepos = { github: readonly string[]; gitlab: readonly string[] }

/** By lowercase path; a path on both forges is left out, as it could mean either. */
export function accessibleRepoForges({
  github,
  gitlab
}: AccessibleRepos): Map<string, 'github' | 'gitlab'> {
  const onGitLab = new Set(gitlab.map((path) => path.toLowerCase()))
  const forges = new Map<string, 'github' | 'gitlab'>()
  for (const path of github) {
    const key = path.toLowerCase()
    if (!onGitLab.delete(key)) {
      forges.set(key, 'github')
    }
  }
  for (const key of onGitLab) {
    forges.set(key, 'gitlab')
  }
  return forges
}

const ADDRESS = /https?:\/\/[^\s<>()[\]"'`|]+/g
// `!12`, `#12` and `group/project!12`. Whole tokens only: not `a#1`, `##1`, `#1.5`, `#1/2` or `#1-a`.
const BARE = /(?<![\w/#!&@.:-])((?:[\w.-]+\/)+[\w.-]+)?([#!])([1-9]\d{0,8})(?![\w#!/-]|\.\d)/g

type Mention = { reference: string; item: string; address: string }

function readMention(text: string): Mention | null {
  const gitlab = parseGitLabIssueOrMRLink(text)
  if (gitlab) {
    const { slug, number, type } = gitlab
    const sign = type === 'mr' ? '!' : '#'
    const route = type === 'mr' ? 'merge_requests' : 'issues'
    const { origin } = new URL(text)
    return {
      reference: `${sign}${number}`,
      item: `${slug.host}/${slug.path}`.toLowerCase(),
      address: `${origin}/${slug.path}/-/${route}/${number}`
    }
  }
  const github = parseGitHubIssueOrPRLink(text)
  if (!github) {
    return null
  }
  const { slug, number, type } = github
  return {
    reference: `#${number}`,
    item: `${slug.host}/${slug.owner}/${slug.repo}`.toLowerCase(),
    address: `${new URL(text).origin}/${slug.owner}/${slug.repo}/${type === 'pr' ? 'pull' : 'issues'}/${number}`
  }
}

/** The addresses a message gives in full for the bare references it also holds, by short reference; a
 *  number two projects share is left out. */
export function mentionedForgeAddresses(content: string): Map<string, string> {
  const bare = new Set(
    Array.from(content.matchAll(BARE), ([, , sign, number]) => `${sign}${number}`)
  )
  if (bare.size === 0) {
    return new Map()
  }
  const mentions = new Map<string, Mention | null>()
  for (const [match] of content.matchAll(ADDRESS)) {
    const mention = readMention(match.replace(/[.,;:!?*_~]+$/, ''))
    if (mention && bare.has(mention.reference)) {
      const known = mentions.get(mention.reference)
      mentions.set(
        mention.reference,
        known === undefined || known?.item === mention.item ? mention : null
      )
    }
  }
  return new Map(
    [...mentions].flatMap(([reference, mention]) =>
      mention ? [[reference, mention.address] as const] : []
    )
  )
}

function gitLabAddress(path: string, sign: string, number: string): string {
  const route = sign === '!' ? 'merge_requests' : 'issues'
  return `https://gitlab.com/${path}/-/${route}/${number}`
}

function addressOf(
  [, path, sign, number]: RegExpMatchArray,
  { mentioned, gitlabProjectPath, accessible, mergeRequestProjectPath }: BareForgeTargets
): string | null {
  if (!sign || !number) {
    return null
  }
  if (path) {
    // Beside a GitLab project, a full project path means GitLab too.
    const forge = gitlabProjectPath ? 'gitlab' : accessible?.get(path.toLowerCase())
    if (forge === 'gitlab') {
      return gitLabAddress(path, sign, number)
    }
    return forge === 'github' && sign === '#' ? `https://github.com/${path}/issues/${number}` : null
  }
  const projectPath = gitlabProjectPath ?? (sign === '!' ? mergeRequestProjectPath : null)
  return (
    mentioned.get(`${sign}${number}`) ??
    (projectPath ? gitLabAddress(projectPath, sign, number) : null)
  )
}

function splitText(value: string, targets: BareForgeTargets): MarkdownNode[] {
  const parts: MarkdownNode[] = []
  let end = 0
  for (const match of value.matchAll(BARE)) {
    const url = addressOf(match, targets)
    if (!url) {
      continue
    }
    if (match.index > end) {
      parts.push({ type: 'text', value: value.slice(end, match.index) })
    }
    parts.push({
      type: 'link',
      url,
      title: null,
      children: [{ type: 'text', value: match[0] }]
    })
    end = match.index + match[0].length
  }
  if (end < value.length) {
    parts.push({ type: 'text', value: value.slice(end) })
  }
  return parts
}

/** Links the bare references in an mdast tree's text whose project is certain, in place. Code and
 *  links are never text here, so they stay as written. */
export function linkBareForgeReferences(node: MarkdownNode, targets: BareForgeTargets): void {
  if (!node.children || /^(?:link|linkReference|image)$/.test(node.type)) {
    return
  }
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text' && child.value !== undefined && child.data === undefined) {
      return splitText(child.value, targets)
    }
    linkBareForgeReferences(child, targets)
    return [child]
  })
}
