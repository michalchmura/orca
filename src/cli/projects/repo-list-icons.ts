import { readRasterImageDataUri } from '../../shared/file-preview/image-data-uri'
import { DEFAULT_REPO_BADGE_COLOR } from '../../shared/repository/appearance/repo-badge-color'
import { sanitizeRepoIcon } from '../../shared/repository/appearance/repo-icon'
import { repoLucideSvg } from '../../shared/repository/appearance/repo-lucide-svg'
import {
  repoMarkKey,
  resolveRepoMarkAppearances,
  type RepoMarkAppearance
} from '../../shared/repository/appearance/repo-mark-appearance'
import type { Repo } from '../../shared/repository/repo-types'
import {
  MAX_REPO_ICON_IDS_PER_READ,
  repoIconFeedKey,
  type RepoIconDataUrlsReply
} from '../../shared/sidebar-list/catalog/repo-icon-data-urls-contract'
import type { RuntimeRepoList } from '../../shared/worktree/catalog/runtime-worktree-contracts'
import type { HandlerContext } from '../dispatch/dispatch'

/** What a page needs to draw a project's icon by itself. A null color is the page's text color. */
export type RepoListIcon =
  | { type: 'image'; dataUrl: string }
  | { type: 'emoji'; emoji: string }
  | { type: 'drawing'; name: string; color: string | null; svg: string }
  | { type: 'letters'; text: string; color: string | null }

type RepoListReply = RuntimeRepoList & { repoIconIds?: Record<string, string> }

const MAX_ICON_DATA_URL_LENGTH = 64 * 1024

function boundedDataUrl(src: string | null | undefined): string | null {
  if (!src || src.length > MAX_ICON_DATA_URL_LENGTH) {
    return null
  }
  const image = readRasterImageDataUri(src)
  return image && /^[A-Za-z0-9+/]+={0,2}$/.test(image.base64)
    ? `data:${image.mimeType};base64,${image.base64}`
    : null
}

/** Small pictures by icon id. A host too old for them, or a failed read, leaves pictures out. */
async function readDataUrls(
  client: HandlerContext['client'],
  ids: readonly string[]
): Promise<Map<string, string | null>> {
  const batches: string[][] = []
  for (let start = 0; start < ids.length; start += MAX_REPO_ICON_IDS_PER_READ) {
    batches.push(ids.slice(start, start + MAX_REPO_ICON_IDS_PER_READ))
  }
  const replies = await Promise.all(
    batches.map((batch) =>
      client.call<RepoIconDataUrlsReply>('sidebarInputs.repoIcons', { ids: batch }).then(
        ({ result }) => result.icons,
        () => []
      )
    )
  )
  return new Map(replies.flat().map(({ id, dataUrl }) => [id, dataUrl]))
}

function listIcon(
  { icon, color }: RepoMarkAppearance,
  smallPicture: string | null | undefined
): RepoListIcon | null {
  const tint = color === DEFAULT_REPO_BADGE_COLOR ? null : color
  if (icon.type === 'image') {
    // A headless host cannot shrink pictures, so one it finds too big may still fit here.
    const dataUrl = boundedDataUrl(smallPicture) ?? boundedDataUrl(icon.src)
    return dataUrl ? { type: 'image', dataUrl } : null
  }
  if (icon.type === 'emoji') {
    return { type: 'emoji', emoji: icon.emoji }
  }
  if (icon.type === 'letters') {
    return { type: 'letters', text: icon.text, color: tint }
  }
  const { name, svg } = repoLucideSvg(icon.name)
  return { type: 'drawing', name, color: tint, svg }
}

/** Adds `icon` to each row, the mark Orca's sidebar draws; a row whose icon can't be read has none. */
export async function withRepoListIcons(
  client: HandlerContext['client'],
  list: RepoListReply
): Promise<Omit<RepoListReply, 'repos'> & { repos: (Repo & { icon?: RepoListIcon })[] }> {
  const iconIds = list.repoIconIds ?? {}
  const pictures = await readDataUrls(client, [...new Set(Object.values(iconIds))])
  const rows = list.repos.map((repo) => ({ ...repo, repoIcon: sanitizeRepoIcon(repo.repoIcon) }))
  const marks = resolveRepoMarkAppearances(rows)
  return {
    ...list,
    repos: list.repos.map((repo, index) => {
      // A newer host can send a kind this CLI can't draw; default letters would be the wrong icon.
      const unknownKind = repo.repoIcon && !rows[index].repoIcon
      const mark = unknownKind ? undefined : marks.get(repoMarkKey(repo))
      const icon = mark && listIcon(mark, pictures.get(iconIds[repoIconFeedKey(repo)]))
      return icon ? { ...repo, icon } : repo
    })
  }
}
