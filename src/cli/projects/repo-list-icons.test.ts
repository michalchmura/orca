import { expect, it } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { withRepoListIcons } from './repo-list-icons'

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const AVATAR = {
  type: 'image',
  src: 'https://git.internal.example/acme.png?size=64',
  source: 'github'
}

const row = (id: string, repoIcon?: unknown, badgeColor = '#737373') => ({
  id,
  path: `/home/someone/${id}`,
  displayName: id,
  addedAt: 1,
  badgeColor,
  repoIcon
})

async function iconsOf(
  repos: object[],
  repoIconIds: Record<string, string> | undefined,
  read: (ids: string[]) => Promise<{ id: string; dataUrl: string | null }[]>
) {
  const client = {
    call: async (_method: string, { ids }: { ids: string[] }) => ({
      result: { icons: await read(ids) }
    })
  }
  const { repos: rows } = await withRepoListIcons(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `call` is read.
    client as unknown as HandlerContext['client'],
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: rows as a host sends them.
    { repos, repoIconIds } as unknown as Parameters<typeof withRepoListIcons>[1]
  )
  return rows.map((repo) => repo.icon)
}

const unsupported = () => Promise.reject(new Error('method_not_found'))

it('gives every kind in a form that needs no Orca code and no address', async () => {
  const icons = await iconsOf(
    [
      row('avatar', AVATAR),
      row('emoji', { type: 'emoji', emoji: '🚀' }),
      row('drawn', { type: 'lucide', name: 'Gauge' }, '#8B5CF6'),
      row('neutral', { type: 'lucide', name: '~' }),
      row('chosen', { type: 'letters', text: 'QX' }, '#14b8a6'),
      row('med-tracker')
    ],
    { 'local|avatar': 'a' },
    async (ids) => ids.map((id) => ({ id, dataUrl: PNG }))
  )
  expect(icons).toEqual([
    { type: 'image', dataUrl: PNG },
    { type: 'emoji', emoji: '🚀' },
    {
      type: 'drawing',
      name: 'Gauge',
      color: '#8b5cf6',
      svg: expect.stringMatching(/^<svg .*<\/svg>$/)
    },
    undefined,
    { type: 'letters', text: 'QX', color: '#14b8a6' },
    { type: 'letters', text: 'MT', color: expect.stringMatching(/^#[0-9a-f]{6}$/) }
  ])
  expect(JSON.stringify(icons)).not.toMatch(/internal\.example|\/home\//)
})

it('leaves out only the pictures an older host cannot send', async () => {
  const repos = [
    row('avatar', AVATAR),
    row('upload', { type: 'image', src: PNG, source: 'upload' }),
    row('emoji', { type: 'emoji', emoji: '🚀' }),
    row('newer', { type: 'hologram' })
  ]
  const expected = [
    undefined,
    { type: 'image', dataUrl: PNG },
    { type: 'emoji', emoji: '🚀' },
    undefined
  ]
  expect(await iconsOf(repos, { 'local|avatar': 'a' }, unsupported)).toEqual(expected)
  expect(await iconsOf(repos, undefined, unsupported)).toEqual(expected)
})

it('refuses what is not a bounded raster picture', async () => {
  const tooLarge = `data:image/png;base64,${'A'.repeat(64 * 1024)}`
  for (const dataUrl of [
    'https://git.internal.example/acme.png',
    'data:image/svg+xml;base64,PHN2Zy8+',
    'data:image/png;base64,AAAA" onerror="x',
    tooLarge
  ]) {
    expect(
      await iconsOf([row('avatar', AVATAR)], { 'local|avatar': 'a' }, async () => [
        { id: 'a', dataUrl }
      ])
    ).toEqual([undefined])
  }
})

it('reads more pictures than one request may ask for', async () => {
  const repos = Array.from({ length: 40 }, (_, index) => row(`r${index}`, AVATAR))
  const ids = Object.fromEntries(repos.map(({ id }) => [`local|${id}`, `icon-${id}`]))
  const icons = await iconsOf(repos, ids, async (asked) => {
    expect(asked.length).toBeLessThanOrEqual(16)
    return asked.map((id) => ({ id, dataUrl: PNG }))
  })
  expect(icons).toEqual(repos.map(() => ({ type: 'image', dataUrl: PNG })))
})
