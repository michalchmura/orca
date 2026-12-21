// @vitest-environment happy-dom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { NativeChatLinkPeekProvider } from '../links/previews/native-chat-link-peek-context'
import { NativeChatMarkdown } from './NativeChatMarkdown'

const originalApi: unknown = window.api

beforeEach(() => {
  Reflect.set(window, 'api', {
    gh: {
      accessibleRepos: async () => ({
        github: ['Azoreon/AZOREON_FINAL'],
        gitlab: ['pjchmura/med-tracker']
      })
    }
  })
})

afterEach(() => {
  cleanup()
  Reflect.set(window, 'api', originalApi)
})

// A bot chats in a folder, which knows no host: only projects the owner's accounts reach are linked.
it('links owner/repo#n in a folder chat only for a project the owner can reach', async () => {
  const { container } = render(
    <NativeChatLinkPeekProvider
      fileLinkContext={{ worktreeId: 'folder:bot-home', runtimeEnvironmentId: null }}
    >
      <NativeChatMarkdown
        content="Ready as azoreon/azoreon_final#3927 and pjchmura/med-tracker!40, not acme/app#7 or #3758."
        variant="document"
      />
    </NativeChatLinkPeekProvider>
  )
  await waitFor(() =>
    expect(Array.from(container.querySelectorAll('a'), (a) => a.getAttribute('href'))).toEqual([
      'https://github.com/azoreon/azoreon_final/issues/3927',
      'https://gitlab.com/pjchmura/med-tracker/-/merge_requests/40'
    ])
  )
  expect(container.textContent).toContain('not acme/app#7 or #3758.')
})
