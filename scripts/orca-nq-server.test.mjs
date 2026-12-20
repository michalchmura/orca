// Runs orca-nq-server.sh in a throwaway HOME: real releases.tar.gz files from a fake GitHub on
// loopback, and stand-ins on PATH for systemctl (it "runs" the server this file answers for), sleep
// (so waits take no time) and, in one test, df.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'orca-nq-server.sh')
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x64'
const TARBALL = `orca-server-linux-${ARCH}.tar.gz`
const SUMS = 'orca-server-sha256sums.txt'
const NQ = 'michalchmura/orca'
const OFFICIAL = 'stablyai/orca'

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { mode })
}

// $FAKE: running = the release the server runs (no file: it is stopped), enabled/ = enabled units,
// log = every call. A release with a "broken" file never comes up, and upgrades the state first, as
// a real one can.
const SYSTEMCTL = `#!/bin/bash
echo "$*" >>"$FAKE/log"
shift
verb=$1; shift
args=(); now=
for arg in "$@"; do case $arg in --now) now=1 ;; -*) ;; *) args+=("$arg") ;; esac; done
unit=\${args[0]:-}
base=$HOME/.local/share/orca-server
start() {
  [ "$1" = orca-server.service ] || return 0
  current=$(basename "$(readlink "$base/current")")
  if [ -e "$base/current/broken" ]; then echo upgraded >"$HOME/.config/orca/profiles/state"; exit 0; fi
  # An older release refuses state that a newer one upgraded.
  grep -q upgraded "$HOME/.config/orca/profiles/state" && exit 0
  echo "$current" >"$FAKE/running"
}
case $verb in
  cat) cat "$HOME/.config/systemd/user/$unit" ;;
  start | restart) start "$unit" ;;
  stop) if [ "$unit" = orca-server.service ]; then rm -f "$FAKE/running"; fi ;;
  enable) touch "$FAKE/enabled/$unit" ;;
  disable) rm -f "$FAKE/enabled/$unit" ;;
  is-enabled) [ -e "$FAKE/enabled/$unit" ] && echo enabled || { echo disabled; exit 1; } ;;
  is-active) [ "$unit" = orca-server.service ] && [ -e "$FAKE/running" ] ;;
  is-failed) exit 1 ;;
  show) echo "Sun 2026-12-20 10:07:12 UTC" ;;
esac
`

const ORCA_IDE = `#!/bin/bash
root=$(dirname "$(dirname "$(readlink -f "$0")")")
case "$1 \${2:-}" in
  "--version ") cat "$root/VERSION" ;;
  "status --json") echo "{\\"result\\":{\\"runtime\\":{\\"reachable\\":true,\\"appVersion\\":\\"$(cat "$root/VERSION")\\"}}}" ;;
  "agent list") cat "$FAKE/agents.json" ;;
  "plugin update") echo "$*" >>"$FAKE/plugin-log"; cat "$FAKE/plugins.json" 2>/dev/null; [ ! -e "$FAKE/plugins.json" ] ;;
esac
`

let github
let githubUrl
let root
const published = { [NQ]: {}, [OFFICIAL]: {} }
const latest = {}

function releaseFolder(dir, version, { broken = false, note = '' } = {}) {
  write(path.join(dir, 'VERSION'), `${version.replace('-nq', '+nq')}\n`)
  write(path.join(dir, 'bin/orca-ide'), ORCA_IDE, 0o755)
  if (note) write(path.join(dir, 'note'), note)
  if (broken) write(path.join(dir, 'broken'), '')
  fs.mkdirSync(path.join(dir, 'runtimes/node-test/bin'), { recursive: true })
  fs.symlinkSync(process.execPath, path.join(dir, 'runtimes/node-test/bin/node'))
}

function publish(version, { repo = NQ, badSum = false, reports = version, ...options } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'release-'))
  releaseFolder(path.join(dir, 'orca-server'), reports, options)
  execFileSync('tar', ['-czf', path.join(dir, TARBALL), '-C', dir, 'orca-server'])
  const bytes = fs.readFileSync(path.join(dir, TARBALL))
  const sum = createHash('sha256').update(badSum ? 'other bytes' : bytes).digest('hex')
  published[repo][`v${version}`] = { [TARBALL]: bytes, [SUMS]: `${sum}  ${TARBALL}\n` }
  latest[repo] = `v${version}`
}

/** A server on `installed`, as `nq orca install` leaves it. */
async function account(installed = '1.4.315-nq.1') {
  const home = fs.mkdtempSync(path.join(root, 'home-'))
  const fake = path.join(home, 'fake')
  const base = path.join(home, '.local/share/orca-server')
  const data = path.join(home, '.config/orca')
  fs.mkdirSync(path.join(fake, 'enabled'), { recursive: true })
  releaseFolder(path.join(base, 'releases', installed), installed)
  fs.symlinkSync(`releases/${installed}`, path.join(base, 'current'))
  write(path.join(fake, 'running'), `${installed}\n`)
  write(path.join(fake, 'enabled/orca-update.timer'), '')
  write(path.join(data, 'profiles/state'), 'original\n')
  write(path.join(data, 'chat-scratch/file'), 'agent work\n')
  write(path.join(fake, 'bin/systemctl'), SYSTEMCTL, 0o755)
  write(path.join(fake, 'bin/sleep'), '#!/bin/bash\nexec /bin/sleep 0.02\n', 0o755)
  const server = http.createServer((_, response) => {
    if (fs.existsSync(path.join(fake, 'running'))) response.end('orca')
    else response.destroy()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  server.unref()
  write(
    path.join(home, '.config/systemd/user/orca-server.service'),
    `[Service]\nExecStart=${base}/current/bin/orca-ide serve --supervise --port ${server.address().port} --bind 127.0.0.1\nEnvironment=ORCA_USER_DATA_PATH=%h/.config/orca\nKillMode=process\n`
  )
  const at = (...parts) => path.join(...parts)
  const env = {
    HOME: home,
    FAKE: fake,
    PATH: `${fake}/bin:/usr/local/bin:/usr/bin:/bin`,
    ORCA_NQ_GITHUB: githubUrl,
    TZ: 'UTC'
  }
  const state = at(home, '.orca-nq/server')
  const self = {
    home,
    fake,
    base,
    data,
    state,
    server,
    start: (...args) => {
      const child = spawn('bash', [SCRIPT, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      child.stdout.on('data', (chunk) => (out += chunk))
      child.stderr.on('data', (chunk) => (out += chunk))
      const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, out })))
      return { child, done }
    },
    run: (...args) => self.start(...args).done,
    agents: (...states) =>
      write(
        at(fake, 'agents.json'),
        JSON.stringify({ result: { agents: states.map((s) => ({ state: s })), truncated: false } })
      ),
    current: () => path.basename(fs.readlinkSync(at(base, 'current'))),
    running: () => fs.readFileSync(at(fake, 'running'), 'utf8').trim(),
    last: () => fs.readFileSync(at(state, 'last'), 'utf8'),
    releases: () => fs.readdirSync(at(base, 'releases')).sort(),
    backups: () => fs.readdirSync(base).filter((name) => name.includes('backup')).sort(),
    stops: () =>
      fs.readFileSync(at(fake, 'log'), 'utf8').split('\n').filter((l) => l === '--user stop orca-server.service').length,
    enabled: () => fs.readdirSync(at(fake, 'enabled')).sort(),
    put: (file, text) => write(at(home, file), text)
  }
  self.agents()
  return self
}

const ok = ({ code, out }) => assert.equal(code, 0, out)
const failed = ({ code, out }, pattern) => {
  assert.equal(code, 1, out)
  assert.match(out, pattern)
}
const until = async (check) => {
  for (let i = 0; i < 500; i++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.fail('timed out')
}
// Backups are named by the second, and nothing here takes one.
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1000))
const ago = (hours) => `${Math.floor(Date.now() / 1000) - hours * 3600}\n`

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-nq-server-test-'))
  github = http.createServer((request, response) => {
    const [, owner, name, ...rest] = request.url.split('/')
    const repo = `${owner}/${name}`
    if (rest.join('/') === 'releases/latest') {
      if (!latest[repo]) return response.destroy()
      return response.writeHead(302, { location: `/${repo}/releases/tag/${latest[repo]}` }).end()
    }
    if (rest[1] === 'tag') return response.end('a release page')
    const body = published[repo]?.[rest[2]]?.[rest[3]]
    return body ? response.end(body) : response.writeHead(404).end()
  })
  await new Promise((resolve) => github.listen(0, '127.0.0.1', resolve))
  githubUrl = `http://127.0.0.1:${github.address().port}`
})
after(() => {
  github.close()
  fs.rmSync(root, { recursive: true, force: true })
})

test('current: changes nothing', async () => {
  const a = await account('1.4.315-nq.1')
  publish('1.4.315-nq.1')
  ok(await a.run('update'))
  assert.match(a.last(), /up to date on 1\.4\.315-nq\.1/)
  assert.equal(a.stops(), 0)
  assert.deepEqual(a.backups(), [])
})

test('newer: backs up, switches and turns the official timer off', async () => {
  const a = await account('1.4.315-nq.9')
  publish('1.4.315-nq.10')
  ok(await a.run('update'))
  assert.equal(a.running(), '1.4.315-nq.10')
  assert.match(a.last(), /updated 1\.4\.315-nq\.9 to 1\.4\.315-nq\.10/)
  assert.equal(a.backups().length, 1)
  const backup = path.join(a.base, a.backups()[0])
  assert.equal(fs.readFileSync(path.join(backup, 'profiles/state'), 'utf8'), 'original\n')
  assert.equal(fs.statSync(backup).mode & 0o777, 0o700)
  assert.deepEqual(a.enabled(), [])
  assert.deepEqual(a.releases(), ['1.4.315-nq.10', '1.4.315-nq.9'])
})

test('older: never goes back, also not from a newer official release', async () => {
  publish('1.4.315-nq.3')
  for (const installed of ['1.4.315-nq.4', '1.4.316']) {
    const a = await account(installed)
    ok(await a.run('update'))
    assert.equal(a.current(), installed)
    assert.equal(a.stops(), 0)
  }
  const a = await account('1.4.315')
  ok(await a.run('update'))
  assert.equal(a.running(), '1.4.315-nq.3')
})

test('bad checksum, wrong version or no answer: fails before the server is touched', async () => {
  const a = await account()
  const untouched = () => {
    assert.equal(a.stops(), 0)
    assert.equal(a.running(), '1.4.315-nq.1')
    assert.deepEqual(a.releases(), ['1.4.315-nq.1'])
  }
  publish('1.4.316-nq.1', { badSum: true })
  failed(await a.run('update'), /checksum mismatch/)
  assert.match(a.last(), /FAILED: checksum mismatch/)
  untouched()
  publish('1.4.316-nq.1', { reports: '1.4.300-nq.1' })
  failed(await a.run('update'), /reports version 1\.4\.300\+nq\.1/)
  untouched()
  delete latest[NQ]
  failed(await a.run('update'), /could not read the newest release/)
  untouched()
  const { out } = await a.run('status')
  assert.match(out, /Last result: .*FAILED: could not read the newest release/)
})

test('busy agent: waits, and updates when the turn ends', async () => {
  const a = await account()
  publish('1.4.316-nq.1')
  a.agents('done', 'working')
  const { done } = a.start('update')
  await until(() => fs.existsSync(path.join(a.state, 'last')))
  assert.match(a.last(), /waiting to install 1\.4\.316-nq\.1, at most until .*: 1 unfinished agents/)
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(a.stops(), 0)
  a.agents('done', 'done')
  ok(await done)
  assert.equal(a.running(), '1.4.316-nq.1')
})

test('plugins: update with no new access at once, also while waiting, and list the rest', async () => {
  const a = await account()
  publish('1.4.316-nq.1')
  a.agents('working')
  write(
    path.join(a.fake, 'plugins.json'),
    JSON.stringify({
      ok: false,
      error: {
        code: 'approval_required',
        data: {
          updates: [{ status: 'updated', pluginKey: 'michalchmura.ensemble', version: '0.5.29' }],
          failed: [],
          approvals: [
            { pluginKey: 'michalchmura.bot-fleet', version: '0.17.0', approveFlag: '--approve sha256-x' }
          ]
        }
      }
    })
  )
  const { child, done } = a.start('update')
  await until(() => fs.existsSync(path.join(a.state, 'last')))
  const calls = () => fs.readFileSync(path.join(a.fake, 'plugin-log'), 'utf8').trim().split('\n')
  assert.deepEqual(calls(), ['plugin update --all --json'])
  // Waits look for plugins again every 5 minutes: ten 30-second checks.
  await until(() => calls().length === 2)
  const { out } = await a.run('status')
  assert.match(out, /Plugins waiting: +michalchmura\.bot-fleet 0\.17\.0 asks for more access: orca-ide plugin update michalchmura\.bot-fleet --approve sha256-x/)
  child.kill('SIGTERM')
  ok(await done)
  assert.equal(a.stops(), 0)
})

test('busy agent: a newer release during the wait replaces the first one', async () => {
  const a = await account()
  publish('1.4.316-nq.1')
  a.agents('blocked')
  const { done } = a.start('update')
  await until(() => fs.existsSync(path.join(a.state, 'last')))
  publish('1.4.316-nq.2')
  await until(() => a.last().includes('1.4.316-nq.2'))
  a.agents()
  ok(await done)
  assert.deepEqual(a.releases(), ['1.4.315-nq.1', '1.4.316-nq.2'])
})

test('busy agent or no answer from Orca: updates after 24 hours, counted across runs', async () => {
  publish('1.4.316-nq.1')
  for (const busy of [(a) => a.agents('working'), (a) => write(path.join(a.fake, 'agents.json'), 'no')]) {
    const a = await account()
    busy(a)
    a.put('.orca-nq/server/waiting-since', ago(23))
    const { child, done } = a.start('update')
    await until(() => fs.existsSync(path.join(a.state, 'last')))
    child.kill('SIGTERM')
    ok(await done)
    assert.match(a.last(), /stopped before it changed anything/)
    assert.equal(a.stops(), 0)
    a.put('.orca-nq/server/waiting-since', ago(25))
    const second = await a.run('update')
    ok(second)
    assert.match(second.out, /busy for 24 hours/)
    assert.equal(a.running(), '1.4.316-nq.1')
    assert.equal(fs.existsSync(path.join(a.state, 'waiting-since')), false)
  }
})

test('failed start: rolls back with the old state, does not retry it, takes the next one', async () => {
  const a = await account()
  publish('1.4.316-nq.1', { broken: true })
  failed(await a.run('update'), /1\.4\.316-nq\.1 did not start, so the server is back on 1\.4\.315-nq\.1/)
  assert.equal(a.running(), '1.4.315-nq.1')
  assert.equal(fs.readFileSync(path.join(a.data, 'profiles/state'), 'utf8'), 'original\n')
  assert.equal(fs.readFileSync(path.join(a.data, 'chat-scratch/file'), 'utf8'), 'agent work\n')
  assert.deepEqual(a.releases(), ['1.4.315-nq.1'])
  assert.deepEqual(a.enabled(), ['orca-update.timer'])
  assert.match(a.last(), /FAILED/)
  // systemd would refuse the old release too without this.
  assert.match(fs.readFileSync(path.join(a.fake, 'log'), 'utf8'), /reset-failed orca-server\.service\n--user start/)
  const stops = a.stops()
  ok(await a.run('update'))
  assert.equal(a.stops(), stops)
  assert.match(a.last(), /staying on 1\.4\.315-nq\.1 until there is a release after 1\.4\.316-nq\.1 did not start/)
  assert.match((await a.run('status')).out, /Skipped release: +1\.4\.316-nq\.1 did not start on/)
  publish('1.4.316-nq.2')
  ok(await a.run('update'))
  assert.equal(a.running(), '1.4.316-nq.2')
  assert.match((await a.run('status')).out, /Previous release: +1\.4\.315-nq\.1, until 20/)
})

test('failed start and a full disk: no state is lost, and the result asks for a person', async () => {
  const a = await account()
  publish('1.4.316-nq.1', { broken: true })
  // Only the copy back fails.
  write(path.join(a.fake, 'bin/cp'), '#!/bin/bash\n[[ $* == *.orca-nq-restore* ]] && exit 1\nexec /bin/cp "$@"\n', 0o755)
  write(path.join(a.data, 'orca-profile-index.json'), 'index\n')
  await a.run('update')
  assert.match(a.last(), /FAILED: .*a person must look\. The data from before is in .*data-backup-/)
  assert.ok(fs.existsSync(path.join(a.data, 'profiles/state')))
  assert.ok(fs.existsSync(path.join(a.data, 'orca-profile-index.json')))
  assert.equal(a.current(), '1.4.315-nq.1')
})

test('failed backup: the server starts again, and not once an hour', async () => {
  const a = await account()
  publish('1.4.316-nq.1')
  fs.chmodSync(path.join(a.data, 'chat-scratch/file'), 0)
  failed(await a.run('update'), /the data backup failed, so the server stays on 1\.4\.315-nq\.1/)
  assert.equal(a.running(), '1.4.315-nq.1')
  assert.deepEqual(a.backups(), [])
  ok(await a.run('update'))
  assert.equal(a.stops(), 1)
})

test('killed in the middle of a switch: the next run finishes it', async () => {
  for (const broken of [false, true]) {
    const a = await account()
    publish('1.4.316-nq.1', { broken })
    // Stops the first run for good right after the flip.
    write(path.join(a.fake, 'bin/sleep'), '#!/bin/bash\nkill -9 $PPID\n', 0o755)
    await a.run('update')
    assert.equal(a.current(), '1.4.316-nq.1')
    write(path.join(a.fake, 'bin/sleep'), '#!/bin/bash\nexec /bin/sleep 0.02\n', 0o755)
    const { code, out } = await a.run('update')
    assert.match(out, /Finishing the interrupted switch/)
    assert.equal(code, broken ? 1 : 0)
    assert.equal(a.running(), broken ? '1.4.315-nq.1' : '1.4.316-nq.1')
    assert.equal(fs.existsSync(path.join(a.state, 'switching')), false)
  }
})

test('two runs at once: the second leaves the work to the first', async () => {
  const a = await account()
  publish('1.4.316-nq.1')
  a.agents('working')
  const first = a.start('update')
  await until(() => fs.existsSync(path.join(a.state, 'last')))
  const second = await a.run('update')
  ok(second)
  assert.match(second.out, /already running: .*waiting to install/)
  a.agents()
  ok(await first.done)
  assert.equal(a.stops(), 1)
})

test('short disk: refuses before the download', async () => {
  const a = await account()
  publish('1.4.316-nq.1')
  write(path.join(a.fake, 'bin/df'), '#!/bin/bash\necho header\necho disk 100 99 1048000 99% /\n', 0o755)
  failed(await a.run('update'), /not enough disk space: 1023 MB free, 1024 MB needed/)
  assert.equal(a.stops(), 0)
})

test('pruning: keeps two backups, current and previous, releases in use and everything foreign', async (t) => {
  const a = await account('1.4.313')
  const foreign = ['data-backup-20250101T000000Z', 'releases/1.4.312', 'releases/1.4.300-nq.1']
  for (const name of foreign) write(path.join(a.base, name, 'keep'), 'foreign')
  let daemon
  for (let n = 1; n <= 5; n++) {
    publish(`1.4.31${n + 3}-nq.1`)
    ok(await a.run('update'))
    if (n === 1) {
      // A terminal daemon that outlives the server which started it.
      const binary = path.join(a.base, 'releases/1.4.314-nq.1/daemon')
      fs.copyFileSync('/bin/sleep', binary)
      daemon = spawn(binary, ['600'])
      t.after(() => daemon.kill())
    }
    if (n === 2) {
      // Someone replaced a folder this script made by one of their own.
      fs.rmSync(path.join(a.base, 'releases/1.4.315-nq.1'), { recursive: true })
      releaseFolder(path.join(a.base, 'releases/.mine'), '1.4.315-nq.1')
      fs.renameSync(path.join(a.base, 'releases/.mine'), path.join(a.base, 'releases/1.4.315-nq.1'))
    }
    await nextSecond()
  }
  assert.deepEqual(a.releases(), [
    '1.4.300-nq.1', '1.4.312', '1.4.313', '1.4.314-nq.1', '1.4.315-nq.1', '1.4.317-nq.1', '1.4.318-nq.1'
  ])
  assert.equal(a.backups().length, 3)
  assert.equal(a.backups()[0], foreign[0])
  daemon.kill()
  await new Promise((resolve) => daemon.on('close', resolve))
  publish('1.4.319-nq.1')
  ok(await a.run('update'))
  assert.equal(a.releases().includes('1.4.314-nq.1'), false)
  for (const name of foreign) assert.ok(fs.existsSync(path.join(a.base, name, 'keep')), name)
})

test('a release folder that differs from the published one is not used', async () => {
  const a = await account()
  publish('1.4.316-nq.1')
  releaseFolder(path.join(a.base, 'releases/1.4.316-nq.1'), '1.4.316-nq.1', { note: 'edited' })
  failed(await a.run('update'), /differs from the published release/)
  assert.equal(a.stops(), 0)
})

test('install, auto, switch and official', async () => {
  const a = await account()
  publish('1.4.316-nq.1')
  publish('1.4.316-nq.2')
  publish('1.4.316', { repo: OFFICIAL })
  for (let i = 0; i < 2; i++) {
    const { code, out } = await a.run('install')
    assert.equal(code, 0, out)
    assert.match(out, /Background updates: on, next run Sun 2026-12-20/)
  }
  assert.deepEqual(a.enabled(), ['orca-nq-update.timer'])
  assert.equal(a.stops(), 0)
  assert.ok(fs.statSync(path.join(a.home, '.orca-nq/orca-nq-server')).mode & 0o100)
  ok(await a.run('auto', 'off'))
  assert.deepEqual(a.enabled(), [])
  ok(await a.run('auto', 'on'))
  assert.deepEqual(a.enabled(), ['orca-nq-update.timer'])
  ok(await a.run('check', 'v1.4.316-nq.1'))
  assert.equal(a.stops(), 0)
  // A person's switch does not wait, and an older choice would be undone within the hour.
  a.agents('working')
  ok(await a.run('switch', 'v1.4.316-nq.1'))
  assert.equal(a.running(), '1.4.316-nq.1')
  assert.deepEqual(a.enabled(), [])
  ok(await a.run('auto', 'on'))
  await nextSecond()
  ok(await a.run('switch', 'v1.4.316-nq.2'))
  assert.deepEqual(a.enabled(), ['orca-nq-update.timer'])
  await nextSecond()
  ok(await a.run('official'))
  assert.equal(a.running(), '1.4.316')
  assert.deepEqual(a.enabled(), ['orca-update.timer'])
})
