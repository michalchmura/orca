import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { rememberRepoSlug, repoSlugCacheKey } from '@/lib/workspace/catalog/repo-slug-cache'
import { githubRepoIdentityKey } from '../../../../../../shared/github/repositories/repository-identity-key'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import {
  NativeChatLinkPeekContext,
  type NativeChatLinkPeek
} from '../previews/native-chat-link-peek-context'

const repo = (id: string, remoteUrl: string): Repo => ({
  id,
  path: `/home/fixture/${id}`,
  displayName: id,
  badgeColor: '#3b82f6',
  addedAt: 0,
  gitRemoteIdentity: {
    canonicalKey: remoteUrl.replace('https://', ''),
    remoteName: 'origin',
    remoteUrl
  }
})
const GITHUB = repo('app', 'https://github.com/acme/app')
const GITLAB = repo('shop', 'https://gitlab.com/acme/web/shop')

type Seed = Pick<GitHubWorkItem, 'type' | 'state' | 'title'> & Partial<GitHubWorkItem>
const GITHUB_ITEMS: Record<number, Seed> = {
  1: { type: 'pr', state: 'open', title: 'Share dialog: view-only links', checksStatus: 'success' },
  2: { type: 'pr', state: 'merged', title: 'Expire share links', checksStatus: 'failure' },
  3: { type: 'pr', state: 'closed', title: 'Share by QR code' },
  4: { type: 'pr', state: 'draft', title: 'Share to a group', checksStatus: 'pending' },
  5: { type: 'issue', state: 'open', title: 'Share links open as editable' },
  6: { type: 'issue', state: 'closed', stateReason: 'completed', title: 'Copy button is missing' },
  7: { type: 'issue', state: 'closed', stateReason: 'not_planned', title: 'Share by fax' },
  8: {
    type: 'pr',
    state: 'open',
    checksStatus: 'failure',
    title:
      'A title far longer than any line has room for, so it ends in an ellipsis and the state stays'
  }
}
const GITLAB_ITEMS = {
  '!1': { state: 'opened', title: 'Faster checkout', checksStatus: 'success' },
  '!2': { state: 'merged', title: 'Demo data in every preview' },
  '!3': { state: 'closed', title: 'Second cart' },
  '!4': { state: 'draft', title: 'Saved carts' },
  '#5': { state: 'opened', title: 'Cart forgets its coupon' },
  '#6': { state: 'closed', title: 'Wrong currency on receipts' }
} as const

const gh = (number: number, name = 'app', kind = 'pull') =>
  `https://github.com/acme/${name}/${kind}/${number}`
const gl = (number: number, kind = 'merge_requests', path = 'acme/web/shop') =>
  `https://gitlab.com/${path}/-/${kind}/${number}`

const STATES = `GitHub: ${gh(1)}, ${gh(2)}, ${gh(3)}, ${gh(4)}, ${gh(5, 'app', 'issues')}, ${gh(6, 'app', 'issues')} and ${gh(7, 'app', 'issues')}. Not readable: ${gh(99)}.

GitLab: ${gl(1)}, ${gl(2)}, ${gl(3)}, ${gl(4)}, ${gl(5, 'issues')} and ${gl(6, 'issues')}. Not readable: ${gl(99)}.`

const LAYOUT = `The new demo data (!2) is merged and live, and [the faster checkout](${gl(1)}) waits for review. MR: ${gl(2)}

- **Other project:** ${gh(8, 'a-project-with-a-very-long-name-indeed')}, and the sentence goes on after it.
- **Long title:** ${gh(8)}
- **In code:** \`#2\`, \`${gh(2)}\`
- **Unsure:** #2 is in two projects here, so it stays text: ${gh(2, 'other')} ${gh(2, 'third')}

| Change | Link |
| --- | --- |
| Share | ${gh(2)} |
| Cart | ${gl(6, 'issues')} |`

// A bot's folder chat: `owner/repo#12` is a pill only for a project the owner's accounts reach.
const FOLDER_CHAT = `The share fix is ready as acme/app#1, after Acme/App#2 and acme/web/shop!2. Someone else's other/lib#5 and a bare #3 stay text.`

// A bot whose workers check out acme/web/shop: `!12` goes there, while `#12` names its items.
const BOT_CHAT = `The Mac checkout for !2 is ready at 6f01d909, and !1 waits for review. Item #5 stays text.`

function seed(): void {
  const key = repoSlugCacheKey(GITHUB)
  if (key) {
    rememberRepoSlug(key, githubRepoIdentityKey({ owner: 'acme', repo: 'app' }))
  }
  const shared = { labels: [], updatedAt: new Date().toISOString(), author: 'sam-dev' }
  window.api.gh.accessibleRepos = async () => ({ github: ['acme/app'], gitlab: ['acme/web/shop'] })
  window.api.gh.workItemByOwnerRepo = async ({ number, owner, repo: name }) => {
    const item = GITHUB_ITEMS[number]
    return item
      ? {
          ...shared,
          ...item,
          id: `${name}-${number}`,
          number,
          url: `https://github.com/${owner}/${name}/${item.type === 'pr' ? 'pull' : 'issues'}/${number}`
        }
      : null
  }
  window.api.gl.workItemByPath = async ({ iid, type, path }) => {
    const item = Object.entries(GITLAB_ITEMS).find(
      ([reference]) => reference === `${type === 'mr' ? '!' : '#'}${iid}`
    )?.[1]
    return item
      ? {
          ...shared,
          id: `${path}-${iid}`,
          type,
          number: iid,
          title: item.title,
          state: item.state,
          url: gl(iid, undefined, path),
          ...('checksStatus' in item
            ? {
                checksSummary: {
                  state: item.checksStatus,
                  total: 1,
                  passed: 1,
                  failed: 0,
                  pending: 0,
                  skipped: 0,
                  neutral: 0
                }
              }
            : {})
        }
      : null
  }
}

const PEEK = {
  githubRepo: null,
  githubRoutingAuthorityKey: 'local',
  webPreviews: null
} as const

const reply = (content: string, width = 760, peek: NativeChatLinkPeek = PEEK) =>
  defineFixture({
    width,
    store: { repos: [GITHUB, GITLAB] },
    setup: seed,
    render: () => (
      <NativeChatLinkPeekContext.Provider value={peek}>
        <div className="native-chat-appearance p-5 text-sm leading-relaxed text-chat-foreground">
          <NativeChatMarkdown content={content} variant="document" />
        </div>
      </NativeChatLinkPeekContext.Provider>
    ),
    interact: async () => {
      await new Promise((resolve) => setTimeout(resolve, 900))
    }
  })

export const states = reply(STATES)
export const layout = reply(LAYOUT)
export const narrow = reply(LAYOUT, 320)
export const folderChat = reply(FOLDER_CHAT, 760, { ...PEEK, isFolderChat: true })
export const botChat = reply(BOT_CHAT, 760, {
  ...PEEK,
  isFolderChat: true,
  botGitlabProjectPath: 'acme/web/shop'
})
