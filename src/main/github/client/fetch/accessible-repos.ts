import type { AccessibleRepos } from '../../../../shared/native-chat/references/bare-forge-references'
import { ghExecFileAsync } from '../../../git/command-runner/hosted-cli/gh-exec-file'
import { glabExecFileAsync } from '../../../git/command-runner/hosted-cli/glab-exec-file'
import { acquire, release } from '../../execution/github-operation-slots'
import {
  acquire as acquireGlab,
  release as releaseGlab
} from '../../../gitlab/requests/glab-request-admission'

const TTL_MS = 15 * 60_000
let cached: { at: number; request: Promise<AccessibleRepos> } | null = null

async function readLines(read: () => Promise<{ stdout: string }>): Promise<string[]> {
  try {
    const { stdout } = await read()
    return stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

async function githubRepos(): Promise<string[]> {
  await acquire()
  try {
    return await readLines(() =>
      ghExecFileAsync(
        [
          'api',
          '--paginate',
          'user/repos?affiliation=owner,collaborator,organization_member&per_page=100',
          '--jq',
          '.[].full_name'
        ],
        { encoding: 'utf-8' }
      )
    )
  } finally {
    release()
  }
}

async function gitlabProjects(): Promise<string[]> {
  await acquireGlab()
  try {
    const pages = await readLines(() =>
      glabExecFileAsync(['api', '--paginate', 'projects?membership=true&simple=true&per_page=100'])
    )
    // `--paginate` prints one JSON array per page.
    return pages.join('').match(/(?<="path_with_namespace":")[^"]+/g) ?? []
  } finally {
    releaseGlab()
  }
}

/** The github.com and gitlab.com projects the signed-in `gh` and `glab` accounts own, collaborate on
 *  or reach through an organization or group. Read again after 15 minutes. */
export function listAccessibleRepos(): Promise<AccessibleRepos> {
  if (cached && Date.now() - cached.at < TTL_MS) {
    return cached.request
  }
  const request = Promise.all([githubRepos(), gitlabProjects()]).then(([github, gitlab]) => ({
    github,
    gitlab
  }))
  cached = { at: Date.now(), request }
  void request.then(({ github, gitlab }) => {
    // A failed read is asked again after a minute, not after the whole TTL.
    if (cached?.request === request && github.length + gitlab.length === 0) {
      cached.at = Date.now() - TTL_MS + 60_000
    }
  })
  return request
}
