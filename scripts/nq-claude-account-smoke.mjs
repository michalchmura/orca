#!/usr/bin/env node
// Checks patch 0013 on a packed orca-server: which Claude account every launched process gets when one
// bot has an account of its own. Made-up accounts and a stub `claude`, in a throwaway HOME, data folder
// and port; nothing signs in anywhere. Run it from an upstream checkout, whose stub it uses:
//   node nq-claude-account-smoke.mjs --archive out/orca-server/orca-server-linux-arm64.tar.gz
import { spawnSync } from 'node:child_process'
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'

const argv = process.argv.slice(2)
let pairingCode
let pairedClient
const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const archive = option('--archive')
const stub = resolve(option('--stub') ?? 'tests/e2e/fixtures/structured-claude-stub.cjs')
const checkout = resolve(dirname(stub), '../../..')
if (!(archive || option('--install')) || !existsSync(stub)) {
  console.error('Usage: nq-claude-account-smoke.mjs --archive <orca-server-*.tar.gz> [--stub <structured-claude-stub.cjs>] [--keep]')
  process.exit(2)
}
const work = realpathSync(mkdtempSync(join(tmpdir(), 'nq-acct-')))
const install = option('--install') ? resolve(option('--install')) : join(work, 'install')
const home = join(work, 'home')
const profile = join(work, 'profile')
const bin = join(work, 'bin')
const limitedStub = join(work, 'claude-stub.cjs')
const launchLog = join(work, 'launches.jsonl')
const runLog = join(work, 'stub.jsonl')
const orca = join(install, 'bin', 'orca-ide')
for (const dir of [install, home, profile, bin, join(work, 'p1'), join(work, 'p2')]) {
  mkdirSync(dir, { recursive: true })
}
// Nothing of the calling shell: inside Orca its variables name the live server.
const env = {
  HOME: home,
  PATH: `${bin}:${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`,
  SHELL: '/bin/bash',
  LANG: 'C.UTF-8',
  TERM: 'xterm-256color',
  ORCA_USER_DATA_PATH: profile,
  ORCA_BACKGROUND_LAUNCH: '1',
  GIT_AUTHOR_NAME: 'nq', GIT_AUTHOR_EMAIL: 'nq@example.test', GIT_COMMITTER_NAME: 'nq', GIT_COMMITTER_EMAIL: 'nq@example.test'
}
const sq = (value) => `'${value.replaceAll("'", `'\\''`)}'`
const login = (email) => JSON.stringify({ oauthAccount: { emailAddress: email, organizationUuid: `org-${email}`, organizationName: 'nq' } })
writeFileSync(join(home, '.bash_profile'), `export PATH=${sq(`${bin}:`)}"$PATH"\n`)
writeFileSync(join(home, '.claude.json'), login('system@example.test'))
// Upstream's stub plus one prompt it lacks: the frames Claude ends a turn with at a usage limit.
const limitFrames = `  if (prompt.includes('hit-limit')) {
    const resetsAt = Math.floor(Date.now() / 1000) + 7200
    const text = "You've hit your session limit"
    write({ type: 'rate_limit_event', uuid: randomUUID(), session_id: sessionId, rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt } })
    write({ type: 'assistant', uuid: randomUUID(), session_id: sessionId, parent_tool_use_id: null, error: 'rate_limit', message: { id: randomUUID(), role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }] } })
    write({ type: 'result', subtype: 'success', uuid: randomUUID(), session_id: sessionId, is_error: true, api_error_status: 429, result: text })
    return
  }
`
const stubSource = readFileSync(stub, 'utf8')
const hook = "  const slow = prompt.includes('slow')\n"
must(stubSource.includes(hook), 'the stub changed: no place for the usage limit')
writeFileSync(limitedStub, stubSource.replace(hook, limitFrames + hook))
writeFileSync(
  join(bin, 'claude'),
  `#!/bin/sh
if [ "$1 $2" = "auth login" ]; then printf '%s' "$NQ_LOGIN" > "$CLAUDE_CONFIG_DIR/.claude.json"; printf '{"claudeAiOauth":{"accessToken":"made-up","refreshToken":"made-up","expiresAt":4102444800000,"scopes":["user:inference"],"subscriptionType":"max"}}' > "$CLAUDE_CONFIG_DIR/.credentials.json"; exit 0; fi
printf '{"pid":%s,"cwd":"%s","dir":"%s","chat":"%s","args":"%s"}\\n' "$$" "$PWD" "$CLAUDE_CONFIG_DIR" "$ORCA_AGENT_SESSION_ID" "$(printf '%s' "$*" | tr -cd 'a-z0-9 =-' | cut -c1-400)" >> ${sq(launchLog)}
exec ${sq(process.execPath)} ${sq(limitedStub)} ${sq(runLog)} "$@"
`
)
chmodSync(join(bin, 'claude'), 0o755)

// The made-up tokens never leave this machine; automatic switching is on, the harder case.
writeFileSync(
  join(profile, 'orca-data.json'),
  JSON.stringify({ settings: { claudeOAuthUsageEnabled: false, httpProxyUrl: 'http://127.0.0.1:9', automaticAccountSwitching: true, automaticAccountSwitchFloors: { claude: 1 } } })
)

let failed = false
try {
  if (archive) {
    must(spawnSync('tar', ['-xzf', resolve(archive), '-C', install, '--strip-components=1']).status === 0, 'untar')
  }
  await main()
} catch (error) {
  failed = true
  console.error(`FAIL ${error instanceof Error ? error.stack : String(error)}`)
} finally {
  stopProcesses()
  if (argv.includes('--keep')) {
    console.log(`kept ${work}`)
  } else {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
process.exit(failed ? 1 : 0)

async function main() {
  for (const name of ['p1', 'p2']) {
    const cwd = join(work, name)
    for (const args of [['init', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', name]]) {
      must(spawnSync('git', args, { cwd, env }).status === 0, `git ${args[0]}`)
    }
  }
  serve()
  const accounts = {}
  for (const name of ['host', 'second', 'third']) {
    cli(['account', 'add', '--agent', 'claude'], { NQ_LOGIN: login(`${name}@example.test`) })
    const { claude } = await rpc('accounts.list', { refreshUsage: false })
    accounts[name] = claude.accounts.find((entry) => entry.email === `${name}@example.test`).id
  }
  const dirOf = (name) => join(profile, 'claude-profiles', accounts[name], 'home')
  cli(['account', 'select', '--agent', 'claude', '--account', 'host@example.test'])
  for (const name of ['p1', 'p2']) {
    cli(['repo', 'add', '--path', join(work, name)])
  }
  const bot = async (name) => (await paired('bots.create', { name, agent: 'claude' })).bot
  const [pinned, other] = [await bot('Pinned'), await bot('Other')]
  const homeChat = async (id) =>
    waitFor(`home chat of ${id}`, async () => (await rpc('bots.list')).bots.find((b) => b.id === id)?.chatSessionId)
  const [pinnedChat, otherChat] = [await homeChat(pinned.id), await homeChat(other.id)]
  await settled(pinnedChat)
  await settled(otherChat)
  expect('before any setting, both bots run on the selected account', [accountOf(pinnedChat), accountOf(otherChat)], ['host', 'host'])

  function accountOf(chat) {
    return nameOf(launches(chat).at(-1)?.dir)
  }
  function nameOf(dir) {
    return Object.keys(accounts).find((name) => dirOf(name) === dir) ?? (dir === '' ? 'system' : dir)
  }
  const accountAt = nameOf
  await scenarios({ accounts, dirOf, pinned, other, pinnedChat, otherChat, accountOf, accountAt })
}

async function scenarios({ accounts, dirOf, pinned, other, pinnedChat, otherChat, accountOf, accountAt }) {
  const p2 = join(work, 'p2')
  const { settings } = await rpc('settings.get')
  expect('automatic account switching is on', settings.automaticAccountSwitching, true)
  const selected = async () => (await rpc('accounts.list', { refreshUsage: false })).claude.activeAccountId
  const setAccount = (account) => cli(['bot', 'set', '--bot', 'Pinned', '--claude-account', account])
  const select = (name) => cli(['account', 'select', '--agent', 'claude', '--account', `${name}@example.test`])
  const alive = (chat) => isAlive(launches(chat).at(-1)?.pid)
  const read = (chat) => cli(['agent', 'read', `orca_session_id:${chat}`, '--limit', '4', '--json'])
  const send = async (chat, text) => {
    cli(['agent', 'send', `orca_session_id:${chat}`, text])
    await replied(chat, text)
  }
  /** The stub logs each prompt it takes, so this waits for this one and then for the end of its turn. */
  async function replied(chat, text) {
    await waitFor(`the agent to take "${text.slice(0, 60)}"`, () => inputs().some((line) => line.includes(JSON.stringify(text).slice(1, -1))))
    await settled(chat)
  }
  /** Runs a command the way the chat's agent would, and returns what it printed. */
  async function runAs(chat, command) {
    const before = jsonl(runLog).length
    await send(chat, `run: ${command}`)
    return (await waitFor(`output of ${command}`, () => jsonl(runLog).slice(before).find((entry) => entry.ran === command))).output
  }
  const newChat = async (before, cwd) =>
    waitFor(`a new chat in ${cwd}`, () => launches().slice(before).find((entry) => entry.cwd.startsWith(cwd) && ![pinnedChat, otherChat].includes(entry.chat)))

  // 1. Setting, listing.
  setAccount('second@example.test')
  must(cli(['bot', 'list']).includes('Claude account: "second@example.test'), 'bot list does not show the account')
  must(refused(['bot', 'set', '--bot', 'Pinned', '--claude-account', 'nobody@example.test']).includes('No managed Claude account'), 'unknown account accepted')
  await send(pinnedChat, 'after the setting')
  await send(otherChat, 'after the setting')
  expect('the bot moves with its next message, the other bot stays', [accountOf(pinnedChat), accountOf(otherChat)], ['second', 'host'])
  expect('the host selection is untouched', await selected(), accounts.host)

  // 2. Workers: another project's worktree, and a worker of that worker.
  writeFileSync(join(work, 'nested.txt'), 'nested work')
  writeFileSync(join(work, 'task.txt'), `run: ${sq(orca)} orchestration worker-start --agent claude --worktree new-child --name nested --spec-file ${sq(join(work, 'nested.txt'))} --json`)
  const start = (worktree, file) => `${sq(orca)} orchestration worker-start --agent claude --worktree ${worktree} --spec-file ${sq(join(work, file))} --json`
  let mark = launches().length
  const started = await runAs(pinnedChat, start(`path:${p2}`, 'task.txt'))
  must(started.includes('dispatchId'), `worker-start: ${started}`)
  const worker = await newChat(mark, p2)
  await settled(worker.chat)
  const nested = await waitFor('the nested worker', () => launches().slice(mark).find((entry) => entry.chat !== worker.chat && entry.chat !== pinnedChat))
  await settled(nested.chat)
  expect("workers in another project's worktree and below it", [accountOf(worker.chat), accountOf(nested.chat)], ['second', 'second'])
  mark = launches().length
  await runAs(otherChat, start(`path:${p2}`, 'nested.txt'))
  const control = await newChat(mark, p2)
  await settled(control.chat)
  expect("the other bot's worker in the same worktree", accountOf(control.chat), 'host')
  mark = launches().length
  await runAs(pinnedChat, `${sq(orca)} agent launch --agent claude --worktree path:${p2} --surface chat --prompt hello --json`)
  expect('an agent the bot launches without a task', accountOf((await newChat(mark, p2)).chat), 'second')

  // 3. A later host selection, and a worker reopened by a message.
  select('third')
  const pids = [launches(pinnedChat).at(-1).pid, launches(worker.chat).at(-1).pid]
  await send(pinnedChat, 'after the host moved')
  await send(otherChat, 'after the host moved')
  expect('a new host selection moves only the other bot', [accountOf(pinnedChat), accountOf(otherChat)], ['second', 'third'])
  expect('and restarts neither the bot nor its worker', [launches(pinnedChat).at(-1).pid, launches(worker.chat).at(-1).pid], pids)
  process.kill(pids[1], 'SIGKILL')
  await waitFor('the worker to end', () => !isAlive(pids[1]))
  await send(worker.chat, 'a later message')
  must(launches(worker.chat).at(-1).pid !== pids[1], 'the worker was not reopened')
  expect('a worker reopened by a later message', accountOf(worker.chat), 'second')

  // 4. A change during a turn.
  const busy = launches(pinnedChat).at(-1).pid
  cli(['agent', 'send', `orca_session_id:${pinnedChat}`, 'run: sleep 4; echo finished the turn'])
  await waitFor('the turn to start', () => inputs().some((line) => line.includes('finished the turn')))
  setAccount('host@example.test')
  must(isAlive(busy), 'the change stopped a working agent')
  await waitFor('the turn to finish', () => jsonl(runLog).some((entry) => entry.output === 'finished the turn\n'))
  await settled(pinnedChat)
  expect('a working agent finishes its turn where it is', [accountOf(pinnedChat), launches(pinnedChat).at(-1).pid], ['second', busy])
  await send(pinnedChat, 'next message')
  await send(worker.chat, 'next message')
  expect('the chat and its worker move with their next message', [accountOf(pinnedChat), accountOf(worker.chat)], ['host', 'host'])
  must(/--resume/.test(launches(pinnedChat).at(-1).args) || launches(pinnedChat).at(-1).args.includes('session-id'), 'no conversation id')
  setAccount('second@example.test')
  await send(pinnedChat, 'back again')

  // A change and a server restart (an update, say) during one turn.
  const kept = launches(pinnedChat).at(-1).pid
  cli(['agent', 'send', `orca_session_id:${pinnedChat}`, 'run: sleep 12; echo survived the restart'])
  await waitFor('the turn to start', () => inputs().some((line) => line.includes('survived the restart')))
  setAccount('host@example.test')
  await restartServer()
  await waitFor('the turn to finish', () => jsonl(runLog).some((entry) => entry.output === 'survived the restart\n'))
  await settled(pinnedChat)
  expect('a working agent also survives a server restart where it is', [accountOf(pinnedChat), launches(pinnedChat).at(-1).pid], ['second', kept])
  await send(pinnedChat, 'after the restart')
  expect('and its chat moves with the next message', accountOf(pinnedChat), 'host')
  setAccount('second@example.test')
  await send(pinnedChat, 'on its account again')
  const since = jsonl(launchLog).length

  // 5. Terminals.
  const homeKey = `folder:${pinned.folderWorkspaceId}`
  const terminals = () => jsonl(launchLog).filter((entry) => !entry.args.includes('input-format') && !entry.args.includes('version'))
  cli(['terminal', 'create', '--worktree', homeKey, '--command', 'claude --in-home'])
  expect('claude in a terminal of its home', accountAt((await waitFor('claude in the home terminal', () => terminals().find((e) => e.args.includes('in-home')))).dir), 'second')
  const refusedTerminal = await runAs(pinnedChat, `${sq(orca)} terminal create --worktree path:${p2} --command claude --json`)
  must(refusedTerminal.includes('runs only on its own Claude account'), `a Claude terminal elsewhere was not refused: ${refusedTerminal}`)
  console.log('PASS a Claude terminal in a workspace that is not its own is refused')
  const shell = JSON.parse(await runAs(pinnedChat, `${sq(orca)} terminal create --worktree path:${p2} --json`)).result.terminal.handle
  cli(['terminal', 'send', '--terminal', shell, '--text', 'claude --typed', '--enter'])
  expect('claude typed in a plain terminal it opened there', accountAt((await waitFor('typed claude', () => terminals().find((e) => e.args.includes('typed')))).dir), 'second')

  // 6. Automation runs.
  mark = launches().length
  const automation = JSON.parse(cli(['automations', 'create', '--name', 'nq', '--bot', 'Pinned', '--trigger', 'daily', '--runs-in', 'new', '--prompt', 'automation run', '--json'])).result
  cli(['automations', 'run', (automation.automation ?? automation).id])
  const run = await waitFor('the automation run', () => launches().slice(mark).find((entry) => ![pinnedChat, otherChat].includes(entry.chat)))
  expect('an automation run', accountOf(run.chat), 'second')

  // 7. A usage limit, with automatic switching on.
  const before = [await selected(), launches(pinnedChat).length]
  await send(pinnedChat, 'hit-limit')
  await quiet(6000)
  expect("the bot's limit moves neither the host nor the bot", [await selected(), accountOf(pinnedChat), launches(pinnedChat).length], [before[0], 'second', before[1]])
  must(/limit/i.test(read(pinnedChat)), `no limit message: ${read(pinnedChat)}`)

  // The same limit on a bot that follows the host does move the host, so the check above means something.
  await send(otherChat, 'hit-limit')
  await waitFor('automatic switching to move the host', async () => (await selected()) !== before[0], 90_000)
  console.log("PASS the other bot's limit does move the host")
  select('third')

  // Beside its chats, Orca starts Claude in the bot's home to list commands for a chat at rest.
  const strays = jsonl(launchLog).slice(since).filter((e) => e.cwd.includes('/bots/pinned') && !e.args.startsWith('--version') && accountAt(e.dir) !== 'second')
  expect("every other Claude process in the bot's home used its account", strays, [])
  must(jsonl(launchLog).slice(since).some((e) => e.cwd.includes('/bots/pinned') && !e.chat && e.args.startsWith('-p')), 'no command listing ran, so nothing was checked')

  // 8. Signed out, then removed.
  const login = ['.claude.json', '.credentials.json'].map((file) => [join(dirOf('second'), file), readFileSync(join(dirOf('second'), file))])
  login.forEach(([file]) => rmSync(file))
  await refusesToStart('signed out')
  must(refused(['bot', 'set', '--bot', 'Other', '--claude-account', 'second@example.test']).includes('signed out'), 'a signed-out account was accepted')
  login.forEach(([file, content]) => writeFileSync(file, content))
  await send(pinnedChat, 'signed in again')
  expect('after signing in again', accountOf(pinnedChat), 'second')
  cli(['account', 'rm', '--agent', 'claude', '--account', 'second@example.test'])
  must(cli(['bot', 'list']).includes('removed account'), 'bot list does not say the account was removed')
  await refusesToStart('removed')

  async function refusesToStart(why) {
    const at = launches(pinnedChat)
    if (isAlive(at.at(-1).pid)) {
      process.kill(at.at(-1).pid, 'SIGKILL')
      await waitFor('the agent to end', () => !isAlive(at.at(-1).pid))
    }
    const sent = spawnCli(['agent', 'send', `orca_session_id:${pinnedChat}`, `while ${why}`])
    await waitFor(`the refusal while ${why}`, () => read(pinnedChat).includes('runs only on its own Claude account'), 15_000).catch((error) => {
      throw new Error(`${error.message}: ${sent.stdout}${sent.stderr}\n${read(pinnedChat)}`)
    })
    await quiet(8000)
    expect(`while ${why} nothing starts, on any account, and nothing retries in a loop`, launches(pinnedChat).length, at.length)
    const output = await runAs(otherChat, 'echo other bot works')
    expect(`while ${why} the other bot works`, [output, accountOf(otherChat)], ['other bot works\n', 'third'])
  }

  // 9. This computer's own sign-in, then back to following the host.
  setAccount('system')
  await send(pinnedChat, 'on the system sign-in')
  expect('the system sign-in', accountOf(pinnedChat), 'system')
  setAccount('none')
  await send(pinnedChat, 'following the host')
  expect('after a reset it follows the host', accountOf(pinnedChat), 'third')
  must(!cli(['bot', 'list']).includes('Claude account:'), 'bot list still shows an account')
}

function inputs() {
  const file = runLog.replace('.jsonl', '-inputs.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
}
function quiet(ms) {
  return new Promise((done) => setTimeout(done, ms))
}
function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

// ---- helpers ----
function must(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

function expect(what, actual, expected) {
  must(JSON.stringify(actual) === JSON.stringify(expected), `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  console.log(`PASS ${what}: ${JSON.stringify(actual)}`)
}

function spawnCli(args, extra = {}) {
  return spawnSync(orca, args, { cwd: work, env: { ...env, ...extra }, encoding: 'utf8', timeout: 120_000 })
}

function cli(args, extra) {
  const at = Date.now()
  const result = spawnCli(args, extra)
  if (argv.includes('--trace')) {
    console.log(`  ${Date.now() - at} ms  orca ${args.slice(0, 3).join(' ')}`)
  }
  must(result.status === 0, `orca ${args.join(' ')} exited ${result.status}: ${result.stdout}${result.stderr}`)
  return result.stdout
}

function refused(args) {
  const result = spawnCli(args)
  must(result.status !== 0, `orca ${args.join(' ')} was not refused: ${result.stdout}`)
  return `${result.stdout}${result.stderr}`
}

function serve() {
  // The server it leaves running would hold a stderr pipe open.
  const log = openSync(join(work, 'serve.log'), 'a')
  const args = ['serve', '--recipe-json', '--project-root', join(work, 'p1'), '--port', '0', '--bind', '127.0.0.1']
  const { status, stdout } = spawnSync(orca, args, { cwd: work, env, encoding: 'utf8', stdio: ['ignore', 'pipe', log], timeout: 120_000 })
  closeSync(log)
  must(status === 0, `serve exited ${status}: ${readFileSync(join(work, 'serve.log'), 'utf8').slice(-4000)}`)
  const recipe = JSON.parse(stdout.trim().split('\n').at(-1))
  pairingCode = recipe.pairingCode ?? recipe.connection?.pairingCode
}

async function restartServer() {
  const { pid } = JSON.parse(readFileSync(join(profile, 'orca-runtime.json'), 'utf8'))
  process.kill(pid, 'SIGTERM')
  await waitFor('the server to stop', () => !isAlive(pid))
  serve()
}

/** A call as a paired desktop makes it: a local caller may be an agent, which cannot create a bot. */
async function paired(method, params) {
  if (!pairedClient) {
    const requests = join(checkout, 'src/shared/remote-runtime')
    const contents = `export { sendRemoteRuntimeRequestOnOwnSocket as send } from '${requests}/requests/remote-runtime-request-own-socket'
export { parsePairingCode } from '${requests}/pairing/pairing'
export { pairedRuntimeConnectionFromOffer as connection } from '${requests}/pairing/paired-runtime-connection'`
    const esbuild = createRequire(join(checkout, 'package.json'))('esbuild')
    const outfile = join(work, 'paired-client.cjs')
    await esbuild.build({ stdin: { contents, resolveDir: checkout }, bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'error' })
    pairedClient = createRequire(import.meta.url)(outfile)
  }
  const reply = await pairedClient.send(pairedClient.connection(pairedClient.parsePairingCode(pairingCode)), method, params, 60_000)
  must(reply.ok, `${method}: ${JSON.stringify(reply.error)}`)
  return reply.result
}

function jsonl(file) {
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
}
/** Chat processes only: a process without a chat reads versions, models or commands. */
function launches(chat) {
  return jsonl(launchLog).filter((entry) => entry.args.includes('input-format') && (chat ? entry.chat === chat : entry.chat))
}

async function waitFor(what, read, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value) {
      return value
    }
    must(Date.now() < deadline, `timed out waiting for ${what}`)
    await new Promise((done) => setTimeout(done, 200))
  }
}

function stateOf(chat) {
  return JSON.parse(cli(['agent', 'show', `orca_session_id:${chat}`, '--json'])).result
}
async function settled(chat) {
  let last
  await waitFor(`${chat} to settle`, () => {
    last = JSON.stringify(stateOf(chat))
    return launches(chat).length > 0 && /"state":"(done|idle|rest)"/.test(last)
  }).catch((error) => {
    throw new Error(`${error.message}; last state ${last}`)
  })
}

function rpc(method, params) {
  const metadata = JSON.parse(readFileSync(join(profile, 'orca-runtime.json'), 'utf8'))
  const transport = [metadata.transport, ...(metadata.transports ?? [])].find((entry) => entry?.kind === 'unix')
  return new Promise((done, reject) => {
    const socket = createConnection(transport.endpoint)
    let text = ''
    socket.setTimeout(60_000, () => socket.destroy(new Error(`${method} timed out`)))
    socket.on('error', reject)
    socket.on('connect', () => socket.write(`${JSON.stringify({ id: randomUUID(), authToken: metadata.authToken, method, params })}\n`))
    socket.on('data', (chunk) => {
      text += chunk
      for (const line of text.split('\n').slice(0, -1)) {
        const frame = JSON.parse(line)
        if (typeof frame.ok === 'boolean') {
          socket.destroy()
          return frame.ok ? done(frame.result) : reject(new Error(`${method}: ${JSON.stringify(frame.error)}`))
        }
      }
    })
  })
}

/** Only what runs from this test's own folders. */
function stopProcesses() {
  const listing = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? ''
  for (const line of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (match && Number(match[1]) !== process.pid && (match[2].includes(work) || match[2].includes(`${install}/`)) && !match[2].includes('nq-claude-account-smoke')) {
      try {
        process.kill(Number(match[1]), 'SIGKILL')
      } catch {}
    }
  }
}
