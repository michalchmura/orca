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
NQ_HOME='${nq}' WORK='${nq}' READY='${nq}/ready.json'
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
  const result = spawnSync('bash', ['-c', script], { encoding: 'utf8' })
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
