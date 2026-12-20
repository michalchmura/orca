import {
  getClosedIssueReason,
  type GitHubWorkItem
} from '../../../../shared/github/work-items/work-item-types'
import { GITHUB_PATHS, GITLAB_PATHS } from './forge-state-icon-paths'

export type Forge = 'github' | 'gitlab'
export type ForgeStateItem = Pick<GitHubWorkItem, 'type' | 'stateReason'> & {
  /** Null while nobody has confirmed it. */
  state: GitHubWorkItem['state'] | null
}
type Presentation = { path: string; tone: string }

const UNKNOWN = 'text-(--forge-unknown)'

/** Draws a state as its own forge does. CI never takes part: it has its own mark. */
export function forgeStatePresentation(forge: Forge, item: ForgeStateItem): Presentation {
  return forge === 'gitlab' ? gitLabState(item) : gitHubState(item)
}

function gitHubState(item: ForgeStateItem): Presentation {
  const isPr = item.type === 'pr'
  switch (item.state) {
    case 'open':
      return {
        path: isPr ? GITHUB_PATHS.pullRequest : GITHUB_PATHS.issueOpened,
        tone: 'text-(--forge-github-open)'
      }
    case 'draft':
      return { path: GITHUB_PATHS.pullRequestDraft, tone: 'text-(--forge-github-neutral)' }
    case 'merged':
      return { path: GITHUB_PATHS.merge, tone: 'text-(--forge-github-done)' }
    case 'closed': {
      if (isPr) {
        return { path: GITHUB_PATHS.pullRequestClosed, tone: 'text-(--forge-github-closed)' }
      }
      // GitHub counts an issue closed before reasons existed as completed.
      const reason = getClosedIssueReason({ ...item, state: 'closed' }) ?? 'completed'
      return reason === 'completed'
        ? { path: GITHUB_PATHS.issueClosed, tone: 'text-(--forge-github-done)' }
        : { path: GITHUB_PATHS.skip, tone: 'text-(--forge-github-neutral)' }
    }
    case null:
      return { path: isPr ? GITHUB_PATHS.pullRequest : GITHUB_PATHS.issueOpened, tone: UNKNOWN }
  }
}

function gitLabState(item: ForgeStateItem): Presentation {
  const isMr = item.type === 'pr'
  const openPath = isMr ? GITLAB_PATHS.mergeRequest : GITLAB_PATHS.issueOpen
  switch (item.state) {
    case 'open':
      return { path: openPath, tone: 'text-(--forge-gitlab-success)' }
    case 'draft':
      return { path: openPath, tone: 'text-(--forge-gitlab-warning)' }
    case 'merged':
      return { path: GITLAB_PATHS.merge, tone: 'text-(--forge-gitlab-info)' }
    case 'closed':
      return isMr
        ? { path: GITLAB_PATHS.mergeRequestClose, tone: 'text-(--forge-gitlab-danger)' }
        : { path: GITLAB_PATHS.issueClose, tone: 'text-(--forge-gitlab-info)' }
    case null:
      return { path: openPath, tone: UNKNOWN }
  }
}
