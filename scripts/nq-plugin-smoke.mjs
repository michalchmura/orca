#!/usr/bin/env node
// Starts a packed orca-server tarball on a throwaway profile and a random loopback port, pairs a
// second throwaway profile, and checks the plugin service answers. Stock orcad fails here with
// "Plugin service is not available on this runtime". Then loads a fixture plugin with an html
// panel and a worker and drives the panel gateway (patch 0003) over HTTP the way a desktop's
// browser tab does. Never touches another server: every process it stops runs from its own temp
// install dir.
//   node nq-plugin-smoke.mjs --archive out/orca-server/orca-server-linux-arm64.tar.gz
import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const archiveIndex = argv.indexOf('--archive')
if (archiveIndex < 0 || !argv[archiveIndex + 1]) {
  console.error('Usage: nq-plugin-smoke.mjs --archive <orca-server-*.tar.gz> [--keep]')
  process.exit(2)
}
const archive = resolve(argv[archiveIndex + 1])
const work = realpathSync(mkdtempSync(join(tmpdir(), 'nq-plugin-smoke-')))
const install = join(work, 'install')
const projectRoot = join(work, 'project')
const serverProfile = join(work, 'server-profile')
const clientProfile = join(work, 'client-profile')
const fixture = join(work, 'fixture-plugin')
const orca = join(install, 'bin', 'orca-ide')
let failed = false

try {
  for (const dir of [install, projectRoot, serverProfile, clientProfile]) {
    mkdirSync(dir, { recursive: true })
  }
  must(spawnSync('tar', ['-xzf', archive, '-C', install, '--strip-components=1']).status === 0, 'untar')
  const version = run([orca, '--version'], serverProfile)
  must(version.status === 0, `orca-ide --version: ${version.stderr}`)
  console.log(`installed ${version.stdout.trim()}`)

  const serve = run(
    [orca, 'serve', '--recipe-json', '--project-root', projectRoot, '--port', '0'],
    serverProfile,
    120_000
  )
  must(serve.status === 0, `serve --recipe-json exited ${serve.status}: ${serve.stderr}`)
  const recipe = JSON.parse(serve.stdout.trim().split('\n').at(-1))
  const pairingCode = recipe.pairingCode ?? recipe.connection?.pairingCode
  must(typeof pairingCode === 'string' && pairingCode.length > 0, `no pairing code: ${serve.stdout}`)
  console.log('PASS server started on a random loopback port and printed a pairing code')

  const paired = (args, timeout = 60_000) =>
    run([orca, '--pairing-code', pairingCode, ...args, '--json'], clientProfile, timeout)

  const list = paired(['plugin', 'list'])
  must(
    list.status === 0 && JSON.parse(list.stdout).ok === true,
    `plugin list failed (stock orcad has no plugin service): ${list.stdout}${list.stderr}`
  )
  console.log('PASS plugin list answered: the plugin service is registered on orcad')

  const on = paired(['plugin', 'system', 'on'])
  must(on.status === 0 && JSON.parse(on.stdout).ok === true, `plugin system on: ${on.stdout}${on.stderr}`)
  const enabled = paired(['plugin', 'list'])
  must(enabled.status === 0 && JSON.parse(enabled.stdout).ok === true, `plugin list after on: ${enabled.stdout}`)
  console.log('PASS plugin system on, plugin list still answers')

  await smokePanelGateway(paired)
} catch (error) {
  failed = true
  console.error(`FAIL ${error instanceof Error ? error.message : String(error)}`)
} finally {
  stopServersFrom(install)
  if (!argv.includes('--keep')) {
    rmSync(work, { recursive: true, force: true })
  }
}
process.exit(failed ? 1 : 0)

function run(command, profile, timeout = 30_000) {
  const [program, ...args] = command
  const log = join(work, `${basename(profile)}.stderr.log`)
  const fd = openSync(log, 'a')
  try {
    const env = { ...process.env, ORCA_USER_DATA_PATH: profile, ORCA_BACKGROUND_LAUNCH: '1' }
    delete env.ORCA_TERMINAL_HOST_BIN
    delete env.ORCA_USE_RUST_PTY_HOST
    const result = spawnSync(program, args, {
      cwd: projectRoot,
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', fd],
      env
    })
    return { ...result, stdout: result.stdout ?? '', stderr: readFileSync(log, 'utf8').slice(-4000) }
  } finally {
    closeSync(fd)
  }
}

// --recipe-json leaves the server running on purpose; stop only what runs from this install.
function stopServersFrom(dir) {
  const listing = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' })
  for (const line of (listing.stdout ?? '').split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (match && match[2].includes(dir) && Number(match[1]) !== process.pid) {
      try {
        process.kill(Number(match[1]), 'SIGKILL')
      } catch {}
    }
  }
}

// The panel gateway: a single-use link, a same-origin POST that sets a path cookie, the sandboxed
// frame, and a bridge call that reaches the plugin's worker and comes back.
async function smokePanelGateway(paired) {
  writeFixturePlugin(fixture)
  const first = paired(['plugin', 'dev', 'load', fixture])
  const fingerprint = JSON.parse(first.stdout)?.error?.data?.approvalFingerprint
  must(typeof fingerprint === 'string', `fixture needs an approval fingerprint: ${first.stdout}${first.stderr}`)
  const loaded = paired(['plugin', 'dev', 'load', fixture, '--approve', fingerprint])
  must(loaded.status === 0 && JSON.parse(loaded.stdout).ok === true, `fixture load: ${loaded.stdout}${loaded.stderr}`)
  const opened = paired(['plugin', 'open', 'local.gwfx'])
  const link = JSON.parse(opened.stdout)?.result
  must(link?.kind === 'link' && /^http:\/\/127\.0\.0\.1:\d+\/open\?t=/.test(link.url), `plugin open: ${opened.stdout}${opened.stderr}`)
  console.log('PASS plugin open answered a loopback gateway link')

  const url = new URL(link.url)
  const host = url.host
  const origin = `http://${host}`
  const token = url.searchParams.get('t')
  const confirm = await http(url.port, `/open?t=${token}`, { host })
  must(confirm.status === 200 && confirm.body.includes('Gateway Fixture'), `confirm page: ${confirm.status}`)
  must((await http(url.port, '/open', { host: `evil.example:${url.port}` })).status === 421, 'non-loopback Host accepted')
  const form = { host, origin, 'content-type': 'application/x-www-form-urlencoded' }
  must((await http(url.port, '/open', { ...form, origin: 'http://evil.example' }, `t=${token}`)).status === 403, 'cross-origin POST spent the link')
  const redeemed = await http(url.port, '/open', form, `t=${token}`)
  must(redeemed.status === 303, `redeem: ${redeemed.status} ${redeemed.body}`)
  must((await http(url.port, '/open', form, `t=${token}`)).status === 410, 'link worked twice')
  const setCookie = String(redeemed.headers['set-cookie'] ?? '')
  const tab = String(redeemed.headers.location)
  must(setCookie.includes(`Path=${tab};`) && setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Strict'), `cookie: ${setCookie}`)
  const cookie = setCookie.split(';')[0]
  console.log('PASS link is single-use, same-origin only, and sets an HttpOnly path cookie')

  must((await http(url.port, tab, { host })).status === 403, 'tab opened without its cookie')
  const page = await http(url.port, tab, { host, cookie })
  must(page.status === 200 && page.body.includes('sandbox="allow-scripts"') && page.body.includes('0 clicks'), `tab page: ${page.status}`)
  const frame = await http(url.port, `${tab}frame?scheme=dark`, { host, cookie })
  must(frame.status === 200 && String(frame.headers['content-security-policy']).includes('sandbox allow-scripts'), `frame: ${frame.status}`)
  const call = await http(
    url.port,
    `${tab}call`,
    { host, origin, cookie, 'content-type': 'application/json', 'x-orca-panel': '1' },
    JSON.stringify({ id: 1, method: 'plugin.request', params: { name: 'counter.add', input: { by: 2 } } })
  )
  const reply = JSON.parse(call.body)
  must(call.status === 200 && reply.result?.output?.total === 2, `bridge call: ${call.status} ${call.body}`)
  console.log('PASS sandboxed frame served; a bridge call reached the worker and answered')
}

function writeFixturePlugin(dir) {
  mkdirSync(join(dir, 'panel'), { recursive: true })
  writeFileSync(join(dir, 'orca-plugin.json'), JSON.stringify({
    manifestVersion: 2,
    id: 'gwfx',
    name: 'Gateway Fixture',
    version: '0.1.0',
    description: 'An html panel with a worker, for the panel gateway smoke.',
    engines: { orca: '>=1.4.248' },
    execution: 'trusted-worker',
    pluginApi: 1,
    main: 'worker.mjs',
    contributes: {
      panels: [{ id: 'main', title: 'Fixture Panel', icon: 'puzzle', entry: 'panel/index.html' }],
      statusBarItems: [{ id: 'count', text: '0 clicks' }]
    },
    capabilities: [{ kind: 'storage:own' }]
  }))
  writeFileSync(join(dir, 'worker.mjs'), [
    'export default function activate(orca) {',
    '  let total = 0',
    "  orca.panels.handle('counter.add', async ({ by }) => {",
    '    total += by',
    "    orca.panels.post('counter.changed', { total })",
    '    return { total }',
    '  })',
    '}',
    ''
  ].join('\n'))
  writeFileSync(join(dir, 'panel', 'index.html'), '<!doctype html><html><body><p id="out">fixture</p></body></html>\n')
}

function http(port, path, headers, body) {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: Number(port), path, method: body === undefined ? 'GET' : 'POST', headers },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (text += chunk))
        res.on('end', () => resolvePromise({ status: res.statusCode, headers: res.headers, body: text }))
      }
    )
    req.on('error', reject)
    req.setTimeout(30_000, () => req.destroy(new Error(`timeout ${path}`)))
    req.end(body)
  })
}

function must(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}
