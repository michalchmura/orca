import { useBots } from '@/lib/bot-catalog'
import type { AppState } from '@/store/types'
import { useAppStoreFieldsWhen } from '@/store/use-app-store-keys'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { botOfHomeWorkspace } from '../../../../../../shared/bots/bot-homes'
import { gitLabProjectPathOf } from './native-chat-github-repo'

/** The one gitlab.com project the bot's live workspaces check out; null for none or several. */
export function botGitLabProjectPath(
  state: Pick<AppState, 'repos' | 'worktreesByRepo'>,
  botId: string
): string | null {
  let found: string | null = null
  for (const worktrees of Object.values(selectWorktreesByRepo(state))) {
    for (const worktree of worktrees) {
      const owner = worktree.botOwner
      if (owner?.botId !== botId || owner.released || worktree.isArchived) {
        continue
      }
      const path = gitLabProjectPathOf(
        state.repos.find((repo) => repo.id === worktree.repoId) ?? null
      )
      if (!path || (found !== null && found.toLowerCase() !== path.toLowerCase())) {
        return null
      }
      found = path
    }
  }
  return found
}

/** For a bot's chat, where `!12` goes: the GitLab project its workers check out. */
export function useBotGitLabProjectPath(folderWorkspaceKey: string | undefined): string | null {
  const botId = botOfHomeWorkspace(
    useBots(folderWorkspaceKey !== undefined),
    folderWorkspaceKey
  )?.id
  return useAppStoreFieldsWhen(
    botId !== undefined,
    ['repos', 'worktreesByRepo'],
    (state) => (botId ? botGitLabProjectPath(state, botId) : null),
    null
  )
}
