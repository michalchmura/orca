import { expect, it } from 'vitest'
import { linkBareForgeReferences, mentionedForgeAddresses } from './bare-forge-references'

function linked(text: string, gitlabProjectPath: string | null, source = text): string[] {
  const tree = {
    type: 'root',
    children: [
      { type: 'paragraph', children: [{ type: 'text', value: text }] },
      { type: 'inlineCode', value: '!43 #12' },
      { type: 'link', url: 'https://example.com', children: [{ type: 'text', value: '!43' }] }
    ]
  }
  linkBareForgeReferences(tree, { mentioned: mentionedForgeAddresses(source), gitlabProjectPath })
  const [paragraph, ...rest] = tree.children
  expect(rest.map((node) => node.type)).toEqual(['inlineCode', 'link'])
  const parts: { type: string; url?: string; value?: string; children?: { value: string }[] }[] =
    paragraph?.children ?? []
  expect(parts.map((part) => part.value ?? part.children?.[0]?.value).join('')).toBe(text)
  return parts.flatMap((part) => part.url ?? [])
}

it('links nothing without a certain project', () => {
  expect(linked('See !43 and #12 and acme/shop!4', null)).toEqual([])
})

it('follows the one address a message gives for that number', () => {
  const mr = 'https://gitlab.com/acme/shop/-/merge_requests/43'
  expect(linked('Live now (!43), not #43.', null, `!43 #43 ${mr}/diffs.`)).toEqual([mr])
  expect(linked('#7', null, '#7 https://github.com/acme/app/pull/7#discussion_r1')).toEqual([
    'https://github.com/acme/app/pull/7'
  ])
})

it('refuses a number that two projects of the message share', () => {
  const two = '#7 https://github.com/acme/app/pull/7 https://github.com/acme/web/pull/7'
  expect(linked('#7', null, two)).toEqual([])
  expect(linked('#7', null, `${two} https://github.com/acme/app/pull/7`)).toEqual([])
})

it("reads numbers as the chat's own GitLab project, whole tokens only", () => {
  const base = 'https://gitlab.com/acme/shop/-'
  expect(linked('!4, #5; other/group/app!6', 'acme/shop')).toEqual([
    `${base}/merge_requests/4`,
    `${base}/issues/5`,
    'https://gitlab.com/other/group/app/-/merge_requests/6'
  ])
  expect(linked('wow!4 a#5 ##5 #1.5 #1/2 !0 #5-x &#39;', 'acme/shop')).toEqual([])
})

it("sends only !n to a bot's GitLab project, as #n there names its items", () => {
  const tree = { type: 'root', children: [{ type: 'text', value: 'MR !72 for #145' }] }
  linkBareForgeReferences(tree, {
    mentioned: new Map(),
    gitlabProjectPath: null,
    mergeRequestProjectPath: 'acme/shop'
  })
  expect(tree.children.flatMap((node) => ('url' in node ? [node.url] : []))).toEqual([
    'https://gitlab.com/acme/shop/-/merge_requests/72'
  ])
})
