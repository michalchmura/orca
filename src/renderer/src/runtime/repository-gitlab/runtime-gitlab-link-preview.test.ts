import { expect, it, vi } from 'vitest'
import { GITLAB_LINK_PREVIEW_RUNTIME_CAPABILITY } from '#shared/source-control/runtime/source-control-runtime-capabilities'
import { createRuntimeGitLabApi, RuntimeCapabilityMissingError } from './runtime-gitlab-api'

const link = {
  repoPath: '/srv/a',
  host: 'gitlab.com',
  path: 'group/a',
  iid: 1,
  type: 'mr'
} as const

it('asks a server that would record the visit nothing for a link preview, but still opens links', async () => {
  const answered = vi.fn()
  const call = async (method: string, _params: unknown, options?: object) => {
    if (options) {
      expect(options).toEqual({ requiredCapability: GITLAB_LINK_PREVIEW_RUNTIME_CAPABILITY })
      throw new RuntimeCapabilityMissingError(method)
    }
    answered(method)
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: both lookups answer null here.
  const gitlab = createRuntimeGitLabApi({ call: call as never })
  await expect(gitlab.workItemByPath({ ...link, preview: true })).resolves.toBeNull()
  expect(answered).not.toHaveBeenCalled()
  await gitlab.workItemByPath(link)
  expect(answered).toHaveBeenCalledOnce()
})
