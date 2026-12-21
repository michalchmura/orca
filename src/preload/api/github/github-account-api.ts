import type {
  GhAccountBindingInventory,
  GhAccountBindingValidationResult
} from '../../../shared/github/accounts/auth-types'
import type { AccessibleRepos } from '../../../shared/native-chat/references/bare-forge-references'

export type GithubAccountApi = {
  /** Absent on clients that can't read the signed-in accounts' projects. */
  accessibleRepos?: () => Promise<AccessibleRepos>
  listBindableAccounts: (args: {
    repoPath: string
    repoId?: string
    refreshCapability?: boolean
  }) => Promise<GhAccountBindingInventory>
  validateAccountBinding: (args: {
    repoPath: string
    repoId?: string
    host: string
    user: string
  }) => Promise<GhAccountBindingValidationResult>
}
