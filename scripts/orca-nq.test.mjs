// What orca-nq.sh says and picks on an Intel Mac once releases carry only an Apple-silicon app. The
// script itself, with GitHub and macOS stood in for; nq-mac-updater-test.sh runs it on a real Mac.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const home = mkdtempSync(path.join(tmpdir(), 'orca-nq-test-'))
after(() => rmSync(home, { recursive: true, force: true }))
const source = readFileSync(new URL('./orca-nq.sh', import.meta.url), 'utf8')
const functions = source.replace(/^main "\$@"$/m, '')
assert.notEqual(functions, source)

/** `apps`: the architectures each release has an app for. */
function run(command, { arch, installed = '', apps }) {
  const nq = mkdtempSync(path.join(home, 'nq-'))
  const feed = Object.keys(apps).map((tag) => `<link href="https://github.com/x/releases/tag/${tag}"/>`)
  writeFileSync(path.join(nq, 'feed'), `${feed.join('\n')}\n`)
  const files = Object.entries(apps).flatMap(([tag, arches]) => arches.map((a) => `${tag}/orca-nq-macos-${a}.zip.sha256`))
  writeFileSync(path.join(nq, 'files'), `${files.join('\n')}\n`)
  const script = `${functions}
NQ_HOME='${nq}' WORK='${nq}' READY='${nq}/ready.json' RELAUNCH='${nq}/relaunch'
ANSWERS='${nq}/plugin-answers' DECISIONS='${nq}/plugin-decisions.json'
arch() { echo ${arch}; }
installed_version() { echo '${installed}'; }
fetch() {
  case "$*" in
    *releases.atom*) cp '${nq}/feed' "$WORK/releases.atom" ;;
    *) grep -qF "$(printf '%s' "$3" | sed 's#.*/download/##')" '${nq}/files' ;;
  esac
}
set_up_key_helper() { :; }
plugin_updates() { :; }
agent_on() { false; }
key_helper_on() { false; }
notify() { say "NOTIFY $1"; }
download_nq() { say "DOWNLOAD $1"; exit 0; }
${command}`
  const result = spawnSync('bash', ['-c', script], { encoding: 'utf8', timeout: 60_000 })
  return { text: result.stdout + result.stderr, code: result.status, nq }
}

const both = { 'v1.4.322-nq.1': ['arm64', 'x64'], 'v1.4.321-nq.2': ['arm64', 'x64'] }
const intelEnded = { ...both, 'v1.4.323-nq.1': ['arm64'] }
const last = '1.4.322+nq.1'

test('an Intel Mac hears that builds ended, and never gets an older release unasked', () => {
  const install = run('cmd_install', { arch: 'x64', apps: intelEnded })
  assert.equal(install.code, 1)
  assert.match(install.text, /Intel Mac.*Apple silicon only.*v1\.4\.323-nq\.1.*install v1\.4\.322-nq\.1/s)
  assert.doesNotMatch(install.text, /DOWNLOAD/)
  assert.match(run('cmd_install v1.4.322-nq.1', { arch: 'x64', apps: intelEnded }).text, /DOWNLOAD v1\.4\.322-nq\.1/)
  assert.match(run('cmd_update', { arch: 'x64', installed: last, apps: intelEnded }).text, /last nq build for Intel Macs.*orca-nq official/)
  assert.match(run('cmd_status', { arch: 'x64', installed: last, apps: intelEnded }).text, /Intel Mac: +no more nq builds; 1\.4\.323\+nq\.1/)
})

test('the background run says it once', () => {
  const { text, nq } = run('cmd_background; cmd_background', { arch: 'x64', installed: last, apps: intelEnded })
  assert.equal(text.match(/NOTIFY/g)?.length, 1)
  assert.ok(existsSync(path.join(nq, 'notified-intel')))
})

test('an Intel Mac that is behind still gets the last Intel build', () => {
  assert.match(run('cmd_update', { arch: 'x64', installed: '1.4.321+nq.2', apps: intelEnded }).text, /DOWNLOAD v1\.4\.322-nq\.1/)
})

test('nothing changes on Apple silicon, or while Intel apps are built', () => {
  assert.match(run('cmd_install', { arch: 'arm64', apps: intelEnded }).text, /DOWNLOAD v1\.4\.323-nq\.1/)
  assert.match(run('cmd_install', { arch: 'x64', apps: both }).text, /DOWNLOAD v1\.4\.322-nq\.1/)
  for (const [arch, apps, installed] of [['arm64', intelEnded, '1.4.323+nq.1'], ['x64', both, last]]) {
    assert.match(run('cmd_update', { arch, installed, apps }).text, /is the newest nq build/)
    assert.doesNotMatch(run('cmd_status; cmd_background', { arch, installed, apps }).text, /Intel|NOTIFY/)
  }
})

// Orca answers nothing while it waits for a keychain prompt, and its command line waits ten minutes for it.
const silentOrca = `trap cleanup EXIT
plugin_updates() { say PLUGINS; sleep 300; }
swap_in() { say "SWAP $1"; exit 0; }`

test('an Orca that answers nothing does not hold up its update', () => {
  const began = Date.now()
  const { text } = run(`${silentOrca}\ncmd_background`, { arch: 'arm64', installed: '1.4.321+nq.2', apps: both })
  assert.match(text, /DOWNLOAD v1\.4\.322-nq\.1/)
  assert.ok(Date.now() - began < 10_000)
})

test('nor does it hide that Orca quit, or a release that comes meanwhile', () => {
  const began = Date.now()
  const { text } = run(
    `${silentOrca}
CHECK_SECONDS=2
download_nq() { say "DOWNLOAD $1"; }
app_running() { [ ! -e "$NQ_HOME/quit" ]; }
notify() {
  say "NOTIFY $1"
  case "$1" in
    *322*) for file in files feed; do sed 's/322/323/' "$NQ_HOME/$file" >"$NQ_HOME/next"; cat "$NQ_HOME/next" >>"$NQ_HOME/$file"; done ;;
    *323*) : >"$NQ_HOME/quit" ;;
  esac
}
cmd_background`,
    { arch: 'arm64', installed: '1.4.321+nq.2', apps: both }
  )
  assert.match(text, /DOWNLOAD v1\.4\.322-nq\.1.*DOWNLOAD v1\.4\.323-nq\.1.*SWAP 1\.4\.323\+nq\.1/s)
  assert.ok(Date.now() - began < 30_000)
})

test('a look that fails, such as before the network is up, is repeated while plugins are slow', () => {
  const { text } = run(
    `${silentOrca}
CHECK_SECONDS=1
latest_tag() { if [ ! -e "$NQ_HOME/online" ]; then : >"$NQ_HOME/online"; return 1; fi; printf 'v1.4.322-nq.1'; }
cmd_background`,
    { arch: 'arm64', installed: '1.4.321+nq.2', apps: both }
  )
  assert.match(text, /DOWNLOAD v1\.4\.322-nq\.1/)
})

test('a plugin approval works without a new app, and once', () => {
  const { text, nq } = run(
    `app_running() { true; }
plugin_helper() { :; }
app_node() { if [ -e "$ANSWERS/abc" ]; then printf 'local\\tx.y\\tprint\\n'; fi; }
orca_cli() { say "CLI $*" >>"$NQ_HOME/cli"; }
plugin_updates() { say UPDATES >>"$NQ_HOME/cli"; }
mkdir "$ANSWERS"; : >"$ANSWERS/abc"; : >"$DECISIONS"
cmd_background; cmd_background; cat "$NQ_HOME/cli"`,
    { arch: 'arm64', installed: last, apps: both }
  )
  assert.match(text, /CLI plugin update x\.y --approve print\nUPDATES\nUPDATES\n$/)
  assert.ok(!existsSync(path.join(nq, 'plugin-answers/abc')))
})

test('an approval that comes while another one runs is kept for the next run', () => {
  const { text } = run(
    `app_running() { true; }
plugin_helper() { :; }
app_node() { for id in $(ls "$ANSWERS"); do printf 'local\\t%s\\tprint\\n' "$id"; done; }
orca_cli() { say "CLI $3" >>"$NQ_HOME/cli"; if [ "$3" = a ]; then : >"$ANSWERS/b"; fi; }
plugin_updates() { :; }
mkdir "$ANSWERS"; : >"$ANSWERS/a"; : >"$DECISIONS"
cmd_background; cmd_background; cmd_background; cat "$NQ_HOME/cli"`,
    { arch: 'arm64', installed: last, apps: both }
  )
  assert.match(text, /CLI a\nCLI b\n$/)
})

test('while nothing is newer it still looks, and leaves the plugins their time', () => {
  const { text } = run(
    `CHECK_SECONDS=1
plugin_updates() { sleep 4; say PLUGINS-DONE; }
latest_tag() { say look >>"$NQ_HOME/looks"; printf 'v1.4.322-nq.1'; }
cmd_background
say "LOOKS $(wc -l <"$NQ_HOME/looks" | tr -d ' ')"`,
    { arch: 'arm64', installed: last, apps: both }
  )
  assert.match(text, /PLUGINS-DONE/)
  assert.ok(Number(text.match(/LOOKS (\d+)/)[1]) >= 3)
  assert.doesNotMatch(text, /DOWNLOAD/)
})

test('the workflow names its architectures in one place', () => {
  const workflow = readFileSync(new URL('../.github/workflows/nq-mac-app.yml', import.meta.url), 'utf8')
  const arches = workflow.match(/MAC_ARCHES: '(.*)'/)[1]
  const missing = workflow.match(/missing="\$\(jq -c .*?'(\[\.assets.*?)' <<<"\$assets"\)"/s)[1]
  const plan = (names) =>
    execFileSync('jq', ['-c', '--argjson', 'force', 'false', '--argjson', 'arches', arches, missing], {
      input: JSON.stringify({ assets: names.map((name) => ({ name })) }),
      encoding: 'utf8'
    }).trim()
  assert.equal(plan(['orca-server-linux-x64.tar.gz']), '["arm64"]')
  assert.equal(plan(['orca-nq-macos-arm64.zip.sha256']), '[]')
})
