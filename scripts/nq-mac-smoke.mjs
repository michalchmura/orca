#!/usr/bin/env node
// Launches a packaged Orca.app the way a user does, then checks over Chromium's debugging port that
// the window came up, that the app and its CLI report the expected nq version, and that "Check for
// Updates" answers with the nq message instead of asking upstream. macOS only; for CI runners: it
// uses the real profile of the account it runs in. With --page-plugin it also checks a plugin page
// (nq-mac-page-check.mjs), which needs an account that never ran Orca.
//   node nq-mac-smoke.mjs --app /Applications/Orca.app --version 1.4.315+nq.2 [--screenshot out.png]
//     [--page-plugin <dir of examples/plugins/hello-page>]
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { checkPluginPage, seedProfile } from './nq-mac-page-check.mjs'

const flag = (name) => {
  const index = process.argv.indexOf(name)
  return index < 0 ? undefined : process.argv[index + 1]
}
const app = flag('--app') && resolve(flag('--app'))
const version = flag('--version')
if (process.platform !== 'darwin' || !app || !version) {
  console.error('Usage (on macOS): nq-mac-smoke.mjs --app <Orca.app> --version <X.Y.Z+nq.N> [--screenshot <png>]')
  process.exit(2)
}
const PORT = 9777
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const run = (program, args) => {
  const result = spawnSync(program, args, { encoding: 'utf8', timeout: 60_000 })
  return { ok: result.status === 0, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim(), stdout: result.stdout ?? '' }
}
function must(condition, message) {
  if (!condition) throw new Error(message)
  console.log(`PASS ${message}`)
}

must(run('codesign', ['--verify', '--deep', '--strict', app]).ok, 'codesign --verify --deep --strict')
const plist = run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', join(app, 'Contents/Info.plist')])
must(plist.stdout.trim() === version, `Info.plist version is ${plist.out}`)
const cli = join(app, 'Contents/Resources/bin/orca')
const cliVersion = run(cli, ['--version'])
must(cliVersion.stdout.trim() === version, `orca --version prints ${cliVersion.out}`)

// A release built before patch 0008 has no sample plugin, so it has no page to check.
const sample = flag('--page-plugin') && resolve(flag('--page-plugin'))
const checksPage = Boolean(sample) && existsSync(join(sample, 'orca-pages.json'))
if (checksPage) seedProfile(join(homedir(), 'Library/Application Support/orca'))
else if (sample) console.log(`SKIP plugin page: no orca-pages.json in ${sample}`)

let log = ''
const child = spawn(join(app, 'Contents/MacOS/Orca'), [`--remote-debugging-port=${PORT}`], {
  stdio: ['ignore', 'pipe', 'pipe']
})
let exited = null
child.on('exit', (code, signal) => (exited = `code ${code}, signal ${signal}`))
for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (log += data))

let socket
try {
  const page = await waitFor('the main window', 120_000, async () => {
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    for (const target of targets.filter((item) => item.type === 'page')) {
      const candidate = await connect(target.webSocketDebuggerUrl)
      if ((await candidate.evaluate('typeof window.api?.updater?.getVersion')) === 'function') {
        return { ...candidate, title: target.title }
      }
      candidate.close()
    }
    return null
  })
  socket = page
  must(true, `the app launched and opened its window ("${page.title}")`)
  const running = await page.evaluate('window.api.updater.getVersion()')
  must(running === version, `the running app reports ${running}`)

  // The main process sets its updater up a few seconds after first paint; check() waits for that.
  await page.evaluate('window.api.updater.check()')
  const status = await page.evaluate('window.api.updater.getStatus()')
  must(
    status?.state === 'error' && /nq build/.test(status.message),
    `Check for Updates stays off upstream's feed: ${JSON.stringify(status)}`
  )
  const local = await waitFor('orca status', 60_000, async () => {
    const answer = JSON.parse(run(cli, ['status', '--json']).stdout)
    return answer.result?.runtime?.appVersion ? answer.result.runtime : null
  })
  must(local.appVersion === version, `orca status reports appVersion ${local.appVersion}`)
  if (checksPage) {
    await checkPluginPage({
      page,
      cli: (args) => run(cli, args).stdout,
      targets: async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(),
      connect,
      waitFor,
      must,
      sample,
      screenshot: flag('--screenshot')?.replace(/\.png$/, '-page.png')
    })
  }
  await sleep(15_000)
  must(exited === null, 'the app is still running 15 s later')
  must(!/\[updater\] release feed pinned/.test(log), 'no release feed was contacted')
  if (flag('--screenshot')) {
    const shot = await page.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(flag('--screenshot'), Buffer.from(shot.data, 'base64'))
  }
} catch (error) {
  console.error(`FAIL ${error instanceof Error ? error.message : String(error)}`)
  console.error(`app exited: ${exited ?? 'no'}\n--- app log ---\n${log.slice(-6000)}`)
  process.exitCode = 1
} finally {
  socket?.close()
  child.kill('SIGTERM')
  for (let i = 0; i < 20 && exited === null; i += 1) await sleep(500)
  if (exited === null) child.kill('SIGKILL')
}
process.exit(process.exitCode ?? 0)

async function waitFor(what, timeoutMs, probe) {
  const deadline = Date.now() + timeoutMs
  let last = 'no answer'
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`the app exited (${exited}) before ${what}`)
    try {
      const found = await probe()
      if (found) return found
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await sleep(1000)
  }
  throw new Error(`timed out waiting for ${what}: ${last}`)
}

async function connect(url) {
  const ws = new WebSocket(url)
  await new Promise((done, fail) => {
    ws.onopen = done
    ws.onerror = () => fail(new Error('debugger socket failed'))
  })
  let id = 0
  const pending = new Map()
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    pending.get(message.id)?.(message)
    pending.delete(message.id)
  }
  const send = (method, params) =>
    new Promise((done, fail) => {
      const key = ++id
      const timer = setTimeout(() => fail(new Error(`${method} timed out`)), 45_000)
      pending.set(key, (message) => {
        clearTimeout(timer)
        if (message.error) fail(new Error(message.error.message))
        else done(message.result)
      })
      ws.send(JSON.stringify({ id: key, method, params }))
    })
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  return { send, evaluate, close: () => ws.close() }
}
