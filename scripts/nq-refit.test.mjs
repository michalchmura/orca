// nq-refit.sh on a small upstream that moved a folder and rewrote a line of ours: moved imports are
// done alone, a real conflict waits for a person, and the export fits the new commit.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nq-refit-'))
after(() => fs.rmSync(work, { recursive: true, force: true }))
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', NQ_FORK_URL: 'file:///nowhere', NQ_UPSTREAM_URL: 'file:///nowhere' }
for (const who of ['AUTHOR', 'COMMITTER']) {
  env[`GIT_${who}_NAME`] = 'test'
  env[`GIT_${who}_EMAIL`] = 'test@example.invalid'
}
const repo = path.join(work, 'upstream')
const fork = path.join(work, 'fork')
const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim()
const refit = (...args) => spawnSync('bash', [path.join(fork, 'scripts/nq-refit.sh'), ...args], { cwd: repo, env, encoding: 'utf8' })
const file = (name) => path.join(repo, name)
const write = (name, text) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true })
  fs.writeFileSync(file(name), text)
}
const edit = (name, from, to) => {
  const text = fs.readFileSync(file(name), 'utf8')
  assert.ok(text.includes(from), `${name}: ${from}`)
  write(name, text.replace(from, to))
}
const commit = (message) => {
  git('add', '-A')
  git('commit', '-qm', message)
}
const patches = () => fs.readdirSync(path.join(fork, 'patches'), { recursive: true }).filter((name) => name.endsWith('.patch')).sort()

test('moves a series to a new upstream commit', () => {
  fs.mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  const body = Array.from({ length: 12 }, (_, i) => `export const v${i} = ${i}\n`).join('')
  write('src/shared/bots/items.ts', `export type Item = string\n${body}`)
  write('src/shared/bots/list.ts', `import type { Item } from './items'\nexport const list: Item[] = []\n${body.replaceAll('v', 'w')}`)
  write('src/main/run.ts', `import type { Item } from '../shared/bots/items'\nexport const first: Item = 'a'\n${body.replaceAll('v', 'r')}`)
  write('gone.txt', 'old\n')
  commit('base')
  git('tag', 'v1')

  // The imports next to ours move upstream, so this conflicts for git and for nobody else.
  edit('src/main/run.ts', "bots/items'\n", "bots/items'\nimport { list } from '../shared/bots/list'\n")
  write('src/main/ours.ts', "import type { Item } from '../shared/bots/items'\nexport const ours: Item = 'x'\n")
  commit('imports only')
  edit('src/main/run.ts', 'r9 = 9', 'r9 = 900')
  write('src/main/alone.ts', "import { list } from '../shared/bots/list'\nexport const alone = list\n")
  commit('real conflict')
  write('src/main/later.ts', "import { list } from '../shared/bots/list'\nexport const later = list\n")
  commit('no conflict at all')
  write('gone.txt', 'new\n')
  commit('taken upstream')
  fs.mkdirSync(path.join(fork, 'patches/main-only'), { recursive: true })
  git('format-patch', '-q', '--full-index', '-o', path.join(fork, 'patches'), 'v1')
  // As with 0026: the title changed, the file name did not.
  fs.renameSync(path.join(fork, 'patches/0001-imports-only.patch'), path.join(fork, 'patches/0001-an-older-title.patch'))
  fs.writeFileSync(path.join(fork, 'patches/main-only/0002-real-conflict.patch'), 'Subject: [PATCH] another title\n\na stand-in for some main in between\n')
  fs.cpSync(here, path.join(fork, 'scripts'), { recursive: true })

  git('checkout', '-q', '-B', 'main', 'v1')
  for (const name of ['items', 'list']) { fs.mkdirSync(file('src/shared/bots/things'), { recursive: true }); git('mv', `src/shared/bots/${name}.ts`, `src/shared/bots/things/${name}.ts`) }
  edit('src/main/run.ts', '../shared/bots/items', '../shared/bots/things/items')
  edit('src/main/run.ts', 'r9 = 9', 'r9 = 99')
  write('gone.txt', 'new\n')
  commit('upstream moves on')
  git('tag', 'v2')

  const started = refit('start', 'v1', 'v2')
  assert.equal(started.status, 1, started.stdout + started.stderr)
  assert.match(started.stdout, /== real conflict\nsrc\/main\/run\.ts: 1 conflicts/)
  assert.match(git('show', 'HEAD:src/main/run.ts'), /things\/items'\nimport \{ list \} from '\.\.\/shared\/bots\/things\/list'/)
  assert.match(git('show', 'HEAD:src/main/ours.ts'), /bots\/things\/items'/)

  const early = refit('go')
  assert.equal(early.status, 1)
  assert.match(early.stderr, /still has conflict marks/)
  const marked = fs.readFileSync(file('src/main/run.ts'), 'utf8')
  write('src/main/run.ts', marked.replace(/<<<<<<< MAIN\n[\s\S]*?>>>>>>> PATCH\n/, 'export const r9 = 990\n'))
  const done = refit('go')
  assert.equal(done.status, 0, done.stdout + done.stderr)
  assert.match(done.stdout, /3 patches on/)
  assert.doesNotMatch(done.stdout, /import to repair/)
  // Repaired in the commit that has the file.
  for (const [at, name] of [['HEAD', 'later'], ['HEAD~1', 'alone']]) { assert.match(git('show', `${at}:src/main/${name}.ts`), /bots\/things\/list'/) }

  const exported = refit('export')
  assert.equal(exported.status, 0, exported.stdout + exported.stderr)
  assert.match(exported.stdout, /REMOVED +0004-taken-upstream\.patch/)
  assert.deepEqual(patches(), ['0001-an-older-title.patch', '0002-real-conflict.patch', '0003-no-conflict-at-all.patch'])
  const tree = git('rev-parse', 'HEAD^{tree}')
  git('checkout', '-q', 'v2')
  git('am', '-q', ...patches().map((name) => path.join(fork, 'patches', name)))
  assert.equal(git('rev-parse', 'HEAD^{tree}'), tree)
})
