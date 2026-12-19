#!/usr/bin/env node
// Starts a packed orca-server tarball on a throwaway profile and a random loopback port, pairs a
// second throwaway profile, and checks the plugin service answers. Stock orcad fails here with
// "Plugin service is not available on this runtime". Never touches another server: every process
// it stops runs from its own temp install dir.
//   node nq-plugin-smoke.mjs --archive out/orca-server/orca-server-linux-arm64.tar.gz
import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync } from 'node:fs'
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

function must(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}
