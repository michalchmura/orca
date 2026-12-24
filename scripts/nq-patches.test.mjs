// The patch files' format, and what the sync does when some of them no longer apply.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const scripts = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(scripts)
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nq-patches-'))
after(() => fs.rmSync(work, { recursive: true, force: true }))

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
for (const who of ['AUTHOR', 'COMMITTER']) {
  env[`GIT_${who}_NAME`] = 'test'
  env[`GIT_${who}_EMAIL`] = 'test@example.invalid'
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
const run = (script, args, options = {}) =>
  spawnSync('bash', [path.join(scripts, script), ...args], { encoding: 'utf8', ...options, env: { ...env, ...options.env } })
const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i}\n`).join('')

/** An upstream whose main moved on after the patches were cut from its tag, as stablyai/orca does. */
function upstream(name, abbrev = '--full-index') {
  const dir = path.join(work, name, 'upstream')
  const patches = path.join(work, name, 'patches')
  fs.mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'uploadpack.allowFilter', 'true')
  git(dir, 'config', 'uploadpack.allowAnySHA1InWant', 'true')
  const commit = (changes, message) => {
    for (const [file, change] of Object.entries(changes)) {
      const at = path.join(dir, file)
      fs.writeFileSync(at, change(fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : ''))
    }
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', message)
  }
  // No two alike: a clone that has one file's old blob must not have another's.
  const files = ['a', 'b', 'c']
  commit(Object.fromEntries(files.map((file) => [file, () => `${file}\n${lines(1, 40)}`])), 'base')
  git(dir, 'tag', 'v1')
  const line = (n, text) => (s) => s.replace(`\n${n}\n`, `\n${text}\n`)
  commit({ a: line(20, '20 ours') }, 'merges')
  commit({ b: line(20, '20 ours') }, 'conflicts')
  commit({ b: line(21, '21 ours') }, 'follows')
  commit({ c: line(20, '20 ours') }, 'applies')
  git(dir, 'format-patch', '-q', abbrev, '-o', patches, 'v1')
  git(dir, 'reset', '-q', '--hard', 'v1')
  // Near our line in a, so only a 3-way merge takes the patch; on our line in b.
  commit({ a: line(18, '18 upstream'), b: line(20, '20 upstream') }, 'upstream')
  return { dir, patches: fs.readdirSync(patches).sort().map((file) => path.join(patches, file)) }
}

/** Fetched as the sync fetches main: shallow, and without the blobs. */
function partialClone({ dir }, name, ref = 'main') {
  const clone = path.join(work, name, 'clone')
  git(work, 'init', '-q', clone)
  git(clone, 'remote', 'add', 'upstream', `file://${dir}`)
  git(clone, 'fetch', '-q', '--filter=blob:none', '--depth=1', 'upstream', ref)
  git(clone, 'checkout', '-q', '--detach', 'FETCH_HEAD')
  return clone
}

const shortHashes = (text) => [...text.matchAll(/^index (?![0-9a-f]{40}\.\.[0-9a-f]{40}\b).*$/gm)].map((m) => m[0])

test('every patch names its files by full hash (git format-patch --full-index)', () => {
  assert.equal(shortHashes('index 1a2b3c4d5e6..6e5d4c3b2a1 100644\n').length, 1)
  for (const dir of ['patches', 'patches/main-only', 'patches/main-only/mac']) {
    if (!fs.existsSync(path.join(root, dir))) { continue }
    for (const file of fs.readdirSync(path.join(root, dir)).filter((name) => name.endsWith('.patch'))) {
      const short = shortHashes(fs.readFileSync(path.join(root, dir, file), 'utf8'))
      assert.deepEqual(short, [], `${dir}/${file} has short hashes: export it with git format-patch --full-index`)
    }
  }
})

test('in a partial clone a patch that needs a 3-way merge applies only with full hashes', () => {
  for (const [abbrev, applies] of [['--abbrev=11', false], ['--full-index', true]]) {
    const source = upstream(`proof${abbrev}`, abbrev)
    const clone = partialClone(source, `proof${abbrev}`)
    const { status, stdout } = run('nq-apply-patches.sh', [source.patches[0]], { cwd: clone })
    assert.equal(status, applies ? 0 : 3, stdout)
    if (!applies) { assert.match(stdout, /could not build fake ancestor/) }
    assert.equal(fs.readFileSync(path.join(clone, 'a'), 'utf8').includes('20 ours'), applies)
  }
})

test('names every patch that does not apply, and applies the rest', () => {
  const source = upstream('list')
  const clone = partialClone(source, 'list')
  const { status, stdout } = run('nq-apply-patches.sh', source.patches, { cwd: clone })
  assert.equal(status, 3, stdout)
  const failed = stdout.split('\n').filter((line) => line.startsWith('patch failed: '))
  assert.equal(failed.length, 2, stdout)
  assert.match(failed[0], /^patch failed: 0002-conflicts\.patch: conflict in b$/)
  assert.match(failed[1], /^patch failed: 0003-follows\.patch: .*\(maybe only because 0002-conflicts\.patch failed\)$/)
  assert.deepEqual(git(clone, 'log', '--format=%s', '-3').split('\n'), ['applies', 'merges', 'upstream'])
  assert.equal(git(clone, 'status', '--porcelain'), '')
})

test('all patches apply on the tag they were cut from', () => {
  const source = upstream('tag')
  const { status, stdout } = run('nq-apply-patches.sh', source.patches, { cwd: partialClone(source, 'tag', 'v1') })
  assert.equal(status, 0, stdout)
  assert.match(stdout, /^4 of 4 patches apply$/m)
})

test('on main, a main-only patch takes the place of the one with its number; the others come last', () => {
  const dir = path.join(work, 'main-set')
  fs.mkdirSync(path.join(dir, 'main-only'), { recursive: true })
  for (const file of ['0001-a.patch', '0002-b.patch', '0003-c.patch', '0004-d.patch']) { fs.writeFileSync(path.join(dir, file), '') }
  for (const file of ['0002-b-for-main.patch', '0003-c.patch', '0009-new.patch']) { fs.writeFileSync(path.join(dir, 'main-only', file), '') }
  fs.writeFileSync(path.join(dir, 'upstream-merged'), '0004-d.patch o/r#1\n')
  const { status, stdout, stderr } = run('nq-main-patches.sh', [dir])
  assert.equal(status, 0, stderr)
  assert.deepEqual(
    stdout.trim().split('\n').map((file) => path.relative(dir, file)),
    ['0001-a.patch', 'main-only/0002-b-for-main.patch', 'main-only/0003-c.patch', 'main-only/0009-new.patch']
  )
})

test('the Mac patches have their own set for main, kept outside patches/mac', () => {
  const dir = path.join(work, 'mac-set')
  for (const file of ['0001-a.patch', 'mac/0001-m.patch', 'mac/0002-n.patch', 'mac/0003-o.patch', 'main-only/mac/0002-n.patch']) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), '')
  }
  fs.writeFileSync(path.join(dir, 'upstream-merged'), 'mac/0003-o.patch o/r#1\n0001-m.patch o/r#1\n')
  const list = (from) => run('nq-main-patches.sh', [from]).stdout.trim().split('\n').map((file) => path.relative(dir, file))
  assert.deepEqual(list(path.join(dir, 'mac')), ['mac/0001-m.patch', 'main-only/mac/0002-n.patch'])
  assert.deepEqual(list(dir), ['0001-a.patch'])
})

/** patches/ for a tag: 0002 and 0003 fit only the old one, and main-only/0001 stands in on newer code. */
function series(name, { standIn = true } = {}) {
  const source = upstream(name)
  const dir = path.dirname(source.patches[0])
  git(source.dir, 'checkout', '-q', '-b', 'work', 'main')
  const b = path.join(source.dir, 'b')
  fs.writeFileSync(b, fs.readFileSync(b, 'utf8').replace('\n20 upstream\n', '\n20 upstream and ours\n'))
  git(source.dir, 'commit', '-qam', 'stand-in')
  fs.writeFileSync(path.join(dir, 'upstream-merged'), '0002-conflicts.patch o/r#1\n0003-follows.patch o/r#1\n')
  if (standIn) { git(source.dir, 'format-patch', '-q', '--full-index', '-1', '--start-number', '9', '-o', path.join(dir, 'main-only')) }
  return { source, dir }
}

test('a release gets the release patches, or the ones for main when only those fit', () => {
  for (const [ref, subjects, note] of [
    ['v1', ['applies', 'follows', 'conflicts', 'merges'], /release patches/],
    ['main', ['stand-in', 'applies', 'merges', 'upstream'], /patches for upstream main/]
  ]) {
    const { source, dir } = series(`series-${ref}`)
    const clone = partialClone(source, `series-${ref}`, ref)
    const { status, stdout } = run('nq-apply-series.sh', [dir], { cwd: clone })
    assert.equal(status, 0, stdout)
    assert.match(stdout, note)
    assert.doesNotMatch(stdout, /patch failed/)
    assert.deepEqual(git(clone, 'log', '--format=%s', '-4').split('\n'), subjects)
  }
})

test('a release that neither set fits names what fails in the closer one', () => {
  const { source, dir } = series('series-none')
  const file = path.join(dir, 'main-only', fs.readdirSync(path.join(dir, 'main-only'))[0])
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('20 upstream', '20 other'))
  const { status, stdout } = run('nq-apply-series.sh', [dir], { cwd: partialClone(source, 'series-none') })
  assert.equal(status, 3, stdout)
  const failed = stdout.split('\n').filter((line) => line.startsWith('patch failed: '))
  assert.equal(failed.length, 1, stdout)
  assert.match(failed[0], /stand-in/)
})

test('without patches for main, a release that does not fit fails once', () => {
  const { source, dir } = series('series-plain', { standIn: false })
  fs.rmSync(path.join(dir, 'upstream-merged'))
  const { status, stdout } = run('nq-apply-series.sh', [dir], { cwd: partialClone(source, 'series-plain') })
  assert.equal(status, 3, stdout)
  assert.equal(stdout.match(/^patch failed: /gm).length, 2, stdout)
  assert.equal(run('nq-apply-series.sh', ['/nowhere'], { cwd: source.dir }).status, 2)
})

test('a broken call is an error, not a list of failed patches', () => {
  const source = upstream('broken')
  assert.equal(run('nq-apply-patches.sh', [], { cwd: source.dir }).status, 2)
  assert.equal(run('nq-apply-patches.sh', ['/nowhere/0001-x.patch'], { cwd: source.dir }).status, 2)
  assert.equal(run('nq-apply-patches.sh', source.patches, { cwd: work }).status, 2)
})

test('the series hash ignores the length of the blob hashes, and nothing else', () => {
  const hash = (name, text) => {
    const dir = path.join(work, 'series', name)
    fs.mkdirSync(path.join(dir, 'mac'), { recursive: true })
    fs.writeFileSync(path.join(dir, '0001-x.patch'), text)
    fs.writeFileSync(path.join(dir, 'mac/0001-y.patch'), 'mac\n')
    const { status, stdout } = run('nq-series-hash.sh', [dir])
    assert.equal(status, 0)
    assert.match(stdout, /^[0-9a-f]{16}\n$/)
    return stdout
  }
  const [a, b] = ['a1'.repeat(20), 'b2'.repeat(20)]
  const patch = (from, to, added = '+x') => `index ${from}..${to} 100644\n@@ -1 +1 @@\n${added}\n`
  const full = hash('full', patch(a, b))
  assert.equal(hash('short', patch(a.slice(0, 11), b.slice(0, 11))), full)
  assert.notEqual(hash('blob', patch(b, a)), full)
  assert.notEqual(hash('line', patch(a, b, '+y')), full)
})

/** `gh` that knows the open issues in `state` and logs what it was asked to change. */
function issues(name, open) {
  const dir = path.join(work, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'gh'),
    `#!/bin/bash
[ -z "$FAIL_GH" ] || exit 1
if [ "$1 $2" = "issue list" ]; then printf '%s\\n' ${open.join(' ')}; exit 0; fi
printf '%s\\n' "$*" >> "${dir}/log"
while [ $# -gt 0 ]; do if [ "$1" = --body-file ]; then cat "$2" > "${dir}/body"; fi; shift; done
`,
    { mode: 0o755 }
  )
  const report = path.join(dir, 'report')
  return (state, text = '', extra = {}) => {
    fs.writeFileSync(report, text)
    fs.rmSync(path.join(dir, 'log'), { force: true })
    const { status, stderr } = run('nq-main-issue.sh', [state, report], {
      env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', RUN_URL: 'https://run', TAG: 'v1', LABEL: 'l', FAIL_GH: '', ...extra }
    })
    const read = (file) => (fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file), 'utf8') : '')
    return { status, stderr, log: read('log'), body: read('body') }
  }
}

test('a break on upstream main opens one issue with every failed patch, updates it, and closes it', () => {
  const report = 'patch failed: 0002-x.patch: conflict in b\npatch failed: 0007-y.patch: conflict in `$(c)`\n2 of 4 patches apply\n'
  const opened = issues('issue-none', [])('broken', report)
  assert.equal(opened.status, 0, opened.stderr)
  assert.match(opened.log, /^issue create .*next upstream release will break/m)
  assert.match(opened.body, /next upstream release will break/)
  for (const line of report.trim().split('\n')) { assert.ok(opened.body.includes(line), line) }

  const again = issues('issue-open', ['7'])
  const updated = again('broken', report)
  assert.match(updated.log, /^issue edit 7 /m)
  assert.doesNotMatch(updated.log, /issue create/)
  assert.match(again('ok').log, /^issue close 7 /m)
  assert.equal(issues('issue-clean', [])('ok').log, '')
})

test('an issue that cannot be written fails the job', () => {
  assert.notEqual(issues('issue-fail', [])('broken', 'patch failed: x\n', { FAIL_GH: '1' }).status, 0)
  assert.notEqual(issues('issue-empty', [])('broken', '').status, 0)
  assert.notEqual(issues('issue-state', [])('').status, 0)
})
