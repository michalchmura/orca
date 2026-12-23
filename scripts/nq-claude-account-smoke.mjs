#!/usr/bin/env node
// Checks patch 0013 on a packed orca-server: which Claude account every launched process gets when one
// bot has an account of its own. Made-up accounts and a stub `claude`, in a throwaway HOME, data folder
// and port; nothing signs in anywhere. Run it from an upstream checkout, whose stub it uses:
//   node nq-claude-account-smoke.mjs --archive out/orca-server/orca-server-linux-arm64.tar.gz
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const argv = process.argv.slice(2)
let pairingCode
let pairedClient
const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const archive = option('--archive')
// `basics`, `limits` and `codex` each run on their own, so runs side by side cover all. `codex` needs a real
// Codex CLI (--codex <path>), which gets a made-up model; without one, `all` leaves that part out.
const part = option('--part') ?? 'all'
const codex = option('--codex')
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
// Upstream's stub plus what it lacks: the frames Claude ends a turn with at a usage limit, while the
// account it runs on is limited (`limit()` below writes the reset into that account's folder).
const limitFrames = `  const limitFile = require('node:path').join(process.env.CLAUDE_CONFIG_DIR, 'nq-limited-until')
  const limitedUntil = fs.existsSync(limitFile) ? Number(fs.readFileSync(limitFile, 'utf8')) : 0
  if (Date.now() / 1000 < limitedUntil) {
    const resetsAt = limitedUntil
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

const codexLimit = join(work, 'codex-limited-until')
const codexLog = join(work, 'codex-requests.jsonl')
if (part === 'codex') {
  must(codex && existsSync(codex), '--part codex needs --codex <path to the Codex CLI>')
  const codexHome = join(home, '.codex')
  mkdirSync(codexHome, { recursive: true })
  const portFile = join(work, 'codex-port')
  const stubScript = join(dirname(fileURLToPath(import.meta.url)), 'nq-codex-model-stub.mjs')
  spawn(process.execPath, [stubScript, portFile, codexLog, codexLimit], { stdio: 'ignore' }).unref()
  for (let i = 0; i < 100 && !existsSync(portFile); i += 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
  }
  writeFileSync(join(codexHome, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'made-up' }))
  writeFileSync(
    join(codexHome, 'config.toml'),
    `model = "gpt-5.5"\nmodel_provider = "nq"\n[model_providers.nq]\nname = "nq"\nbase_url = "http://127.0.0.1:${readFileSync(portFile, 'utf8')}/v1"\nwire_api = "responses"\nrequest_max_retries = 0\nstream_max_retries = 0\n`
  )
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nexec ${sq(realpathSync(codex))} "$@"\n`)
  chmodSync(join(bin, 'codex'), 0o755)
}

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
  if (part === 'codex') {
    await codexScenarios({ accounts, dirOf, pinnedChat, otherChat, accountOf })
    return
  }
  await scenarios({ accounts, dirOf, pinned, other, pinnedChat, otherChat, accountOf, accountAt })
}

/** Rules across agents: every Claude account before Codex, back to Claude, and waiting when all are spent. */
async function codexScenarios({ accounts, dirOf, pinnedChat, otherChat, accountOf }) {
  const now = () => Math.floor(Date.now() / 1000)
  const limit = (name, seconds) => {
    const until = now() + seconds
    writeFileSync(name === 'codex' ? codexLimit : join(dirOf(name), 'nq-limited-until'), String(until))
    return until
  }
  const until = (at) => quiet(Math.max(0, at - now()) * 1000 + 1500)
  const post = (chat, text) => cli(['agent', 'send', `orca_session_id:${chat}`, text])
  const agentOf = (chat) => /"(?:agent|provider)": ?"(claude|codex)"/.exec(JSON.stringify(stateOf(chat)))?.[1]
  const codexTook = (text) => waitFor(`Codex to take "${text}"`, () => jsonl(codexLog).find((entry) => !entry.limited && JSON.stringify(entry.input).includes(text)), 90_000)
  const notice = (chat, text) => waitFor(`the notice "${text}"`, () => noticesOf(chat).find((entry) => entry.includes(text)), 40_000)
  const selected = async () => (await rpc('accounts.list', { refreshUsage: false })).claude.activeAccountId

  cli(['bot', 'set', '--bot', 'Pinned', '--claude-account', 'second@example.test', '--fallback', 'codex'])
  cli(['bot', 'set', '--bot', 'Other', '--fallback', 'codex'])
  console.log(cli(['bot', 'show', '--bot', 'Pinned']).trim())
  await sendTo(pinnedChat, 'remember the word TURNIP')
  expect('it starts on its own Claude account', [accountOf(pinnedChat), agentOf(pinnedChat)], ['second', 'claude'])

  let ownReset = limit('second', 110)
  post(pinnedChat, 'the own account is spent')
  await waitFor('the next Claude account', () => accountOf(pinnedChat) === 'third', 90_000)
  await settled(pinnedChat)
  await quiet(12_000)
  expect('another Claude account goes before Codex', [agentOf(pinnedChat), jsonl(codexLog).length], ['claude', 0])

  limit('third', 900)
  limit('host', 900)
  post(pinnedChat, 'every Claude account is spent')
  const request = await codexTook('TURNIP')
  expect('then the chat goes on with Codex, with its history', [agentOf(pinnedChat), JSON.stringify(request.input).includes('every Claude account is spent')], ['codex', true])
  console.log(`PASS and says so: ${await notice(pinnedChat, 'goes on with Codex')}`)
  must(!noticesOf(pinnedChat).some((text) => text.startsWith('All saved Claude accounts')), 'the chat was also told that it waits for Claude')
  expect('the host selection stays', await selected(), accounts.host)
  await settled(pinnedChat)
  const claudeRuns = launches(pinnedChat).length
  post(pinnedChat, 'a further turn on Codex')
  await codexTook('a further turn on Codex')
  expect('further turns stay on Codex while Claude is spent', launches(pinnedChat).length, claudeRuns)

  // A worker of that bot, whose Task goes on with Codex and reports to its coordinator.
  writeFileSync(join(work, 'report.txt'), `run: ${sq(orca)} orchestration send --type worker_done --subject done --body 'Codex did it.' --task-id {task} --dispatch-id {dispatch} --outcome succeeded`)
  post(pinnedChat, `run: ${sq(orca)} orchestration worker-start --agent claude --worktree path:${join(work, 'p2')} --spec-file ${sq(join(work, 'report.txt'))} --json > ${sq(join(work, 'started.json'))}`)
  const started = await waitFor('the worker start', () => existsSync(join(work, 'started.json')) && readFileSync(join(work, 'started.json'), 'utf8').trim())
  const { taskId, dispatchId } = JSON.parse(started).result
  const showWorker = (id) => JSON.stringify(JSON.parse(cli(['orchestration', 'worker-show', '--dispatch', id, '--json'])).result)
  const report = await codexTook(taskId)
  const movedTo = /\bctx_\w+/.exec(JSON.stringify(report.input.at(-1)))?.[0]
  must(movedTo && movedTo !== dispatchId, `no new Dispatch: ${movedTo}`)
  await waitFor('worker_done of the moved worker', () => /"state":"(completed|succeeded|done)"/.test(showWorker(movedTo)), 60_000).catch((error) => { throw new Error(`${error.message}: ${showWorker(movedTo)}`) })
  console.log('PASS a worker whose Claude accounts are spent goes on with Codex and reports worker_done')
  await codexTook('Codex did it.')
  console.log('PASS and its coordinator, on Codex by now, got the report')

  // The other bot follows the host: the host's accounts go first there too.
  post(otherChat, 'a bot without an account of its own')
  await codexTook('a bot without an account of its own')
  expect('a bot that follows the host goes on with Codex as well', agentOf(otherChat), 'codex')

  // The own account has room again.
  await settled(pinnedChat)
  await until(ownReset)
  await sendTo(pinnedChat, 'Claude has room again')
  expect('new turns go back to the own Claude account', [agentOf(pinnedChat), accountOf(pinnedChat)], ['claude', 'second'])
  console.log(`PASS and says so: ${await notice(pinnedChat, 'is back on it')}`)
  await quiet(12_000)
  expect('and stay there', [agentOf(pinnedChat), accountOf(pinnedChat)], ['claude', 'second'])

  // Nobody signed in to Claude: the message that finds out is refused, the next one goes to Codex.
  const logins = ['second', 'third', 'host'].flatMap((name) => ['.claude.json', '.credentials.json'].map((file) => join(dirOf(name), file))).map((file) => [file, readFileSync(file)])
  logins.forEach(([file]) => rmSync(file))
  const { pid } = launches(pinnedChat).at(-1)
  process.kill(pid, 'SIGKILL')
  await waitFor('the agent to end', () => !isAlive(pid))
  post(pinnedChat, 'nobody is signed in')
  await waitFor('the refusal', () => cli(['agent', 'read', `orca_session_id:${pinnedChat}`, '--limit', '4', '--json']).includes('own Claude account is signed out or was removed'))
  post(pinnedChat, 'still nobody is signed in')
  await codexTook('still nobody is signed in')
  console.log('PASS with every Claude account signed out the chat says why and goes on with Codex')
  logins.forEach(([file, content]) => writeFileSync(file, content))
  await settled(pinnedChat)
  await quiet(31_000)
  post(pinnedChat, 'signed in again')
  await codexTook('signed in again')
  await settled(pinnedChat)
  await sendTo(pinnedChat, 'back after the sign-in')
  expect('and returns after a new sign-in', [agentOf(pinnedChat), accountOf(pinnedChat)], ['claude', 'second'])

  // Once more onto Codex, then everything spent.
  ownReset = limit('second', 80)
  post(pinnedChat, 'spent once more')
  await codexTook('spent once more')
  await settled(pinnedChat)
  limit('codex', 900)
  post(pinnedChat, 'nothing has usage left')
  console.log(`PASS with everything spent it says what it waits for: ${await notice(pinnedChat, 'are out of usage')}`)
  const before = launches(pinnedChat).length
  await until(ownReset)
  await waitFor('the chat to go on by itself', () => launches(pinnedChat).length > before && accountOf(pinnedChat) === 'second', 60_000)
  await settled(pinnedChat)
  expect('and goes on by itself with the first that resets', [agentOf(pinnedChat), accountOf(pinnedChat), launches(pinnedChat).length - before], ['claude', 'second', 1])

  async function sendTo(chat, text) {
    post(chat, text)
    await waitFor(`Claude to take "${text}"`, () => inputs().some((line) => line.includes(text)))
    await settled(chat)
  }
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
  const newChat = async (before, cwd) => {
    const known = new Set(launches().slice(0, before).map((entry) => entry.chat))
    return waitFor(`a new chat in ${cwd}`, () => launches().slice(before).find((entry) => entry.cwd.startsWith(cwd) && !known.has(entry.chat)))
  }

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

  let since = 0
  if (part !== 'limits') {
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
  since = jsonl(launchLog).length

  // 5. Terminals.
  const homeKey = `folder:${pinned.folderWorkspaceId}`
  const terminals = () => jsonl(launchLog).filter((entry) => !entry.args.includes('input-format') && !entry.args.includes('version'))
  cli(['terminal', 'create', '--worktree', homeKey, '--command', 'claude --in-home'])
  expect('claude in a terminal of its home', accountAt((await waitFor('claude in the home terminal', () => terminals().find((e) => e.args.includes('in-home')))).dir), 'second')
  const refusedTerminal = await runAs(pinnedChat, `${sq(orca)} terminal create --worktree path:${p2} --command claude --json`)
  must(refusedTerminal.includes('runs on a Claude account of its own'), `a Claude terminal elsewhere was not refused: ${refusedTerminal}`)
  console.log('PASS a Claude terminal in a workspace that is not its own is refused')
  const shell = JSON.parse(await runAs(pinnedChat, `${sq(orca)} terminal create --worktree path:${p2} --json`)).result.terminal.handle
  cli(['terminal', 'send', '--terminal', shell, '--text', 'claude --typed', '--enter'])
  expect('claude typed in a plain terminal it opened there', accountAt((await waitFor('typed claude', () => terminals().find((e) => e.args.includes('typed')))).dir), 'second')


  const strays = jsonl(launchLog).slice(since).filter((e) => e.cwd.includes('/bots/pinned') && !e.args.startsWith('--version') && accountAt(e.dir) !== 'second')
  expect("every other Claude process in the bot's home used its account", strays, [])
  }

  // 6. Automation runs.
  mark = launches().length
  const automation = JSON.parse(cli(['automations', 'create', '--name', 'nq', '--bot', 'Pinned', '--trigger', 'daily', '--runs-in', 'new', '--prompt', 'automation run', '--json'])).result
  cli(['automations', 'run', (automation.automation ?? automation).id])
  const run = await waitFor('the automation run', () => launches().slice(mark).find((entry) => ![pinnedChat, otherChat].includes(entry.chat)))
  expect('an automation run', accountOf(run.chat), 'second')

  if (part === 'basics') {
    return
  }

  // 7. Usage limits, with automatic switching on.
  const now = () => Math.floor(Date.now() / 1000)
  const limit = (name, seconds) => {
    const until = now() + seconds
    writeFileSync(join(dirOf(name), 'nq-limited-until'), String(until))
    return until
  }
  const until = (at) => quiet(Math.max(0, at - now()) * 1000 + 1500)
  const runsOn = (chat, name) => waitFor(`${chat} on ${name}`, () => accountOf(chat) === name, 90_000)
  /** Orca's own lines in a chat, which `agent read` leaves out. */
  const notes = async (chat, text) => (await waitFor(`the notice "${text}"`, () => noticesOf(chat).some((notice) => notice.startsWith(text)), 30_000)) && true
  select('host')
  await send(otherChat, 'on the host account')
  const limitsFrom = jsonl(launchLog).length
  let reset = limit('second', 45)
  cli(['agent', 'send', `orca_session_id:${pinnedChat}`, 'work that meets the limit'])
  await runsOn(pinnedChat, 'third')
  await settled(pinnedChat)
  expect('at its limit the bot goes on with the next saved account, and the host stays', [accountOf(pinnedChat), await selected()], ['third', accounts.host])
  must(inputs().some((line) => line.includes('usage limit') || line.includes('Continue')), 'the work was not continued')
  expect('and its chat says so', await notes(pinnedChat, 'Moved to third@example.test.'), true)
  must(cli(['bot', 'list']).includes('now on third@example.test'), 'bot list does not name the account in use')
  const [standInPid, otherPid] = [launches(pinnedChat).at(-1).pid, launches(otherChat).at(-1).pid]
  await send(worker.chat, 'more work')
  expect('its worker moves with it', accountOf(worker.chat), 'third')
  await send(pinnedChat, 'still limited')
  await send(otherChat, 'while the other bot is limited')
  expect('nothing moves back before the reset, and the other bot does not move', [accountOf(pinnedChat), launches(pinnedChat).at(-1).pid, accountOf(otherChat), launches(otherChat).at(-1).pid], ['third', standInPid, 'host', otherPid])
  cli(['agent', 'send', `orca_session_id:${pinnedChat}`, `run: sleep ${Math.max(5, reset - now() + 6)}; echo worked across the reset`])
  await waitFor('the turn to start', () => inputs().some((line) => line.includes('worked across the reset')))
  await until(reset)
  cli(['bot', 'list'])
  expect('a turn that runs across the reset stays where it is', [accountOf(pinnedChat), isAlive(standInPid)], ['third', true])
  await waitFor('the turn to finish', () => jsonl(runLog).some((entry) => entry.output === 'worked across the reset\n'))
  await settled(pinnedChat)
  await send(pinnedChat, 'after the reset')
  await send(worker.chat, 'after the reset')
  expect('the next turns go back to the own account', [accountOf(pinnedChat), accountOf(worker.chat), await selected()], ['second', 'second', accounts.host])
  expect('and the chat says so', await notes(pinnedChat, 'Moved to second@example.test.'), true)

  // An automation run and a new worker that start on the spent account go on elsewhere too.
  reset = limit('second', 60)
  cli(['agent', 'send', `orca_session_id:${worker.chat}`, 'the worker meets the limit'])
  await runsOn(worker.chat, 'third')
  await settled(worker.chat)
  const { taskId, dispatchId } = JSON.parse(started).result
  await runAs(worker.chat, `${sq(orca)} orchestration send --type worker_done --subject done --body 'It is done.' --task-id ${taskId} --dispatch-id ${dispatchId} --outcome succeeded --json`)
  const report = () => cli(['orchestration', 'worker-show', '--dispatch', dispatchId, '--json'])
  await waitFor('the report', () => /"state": ?"(completed|succeeded|done)"/.test(report())).catch((error) => { throw new Error(`${error.message}: ${report()}`) })
  console.log('PASS a worker that met the limit itself goes on with the next account and reports worker_done')
  mark = launches().length
  cli(['automations', 'run', (automation.automation ?? automation).id])
  const limitedRun = await waitFor('the automation run', () => launches().slice(mark).find((entry) => !launches().slice(0, mark).some((old) => old.chat === entry.chat)))
  await runsOn(limitedRun.chat, 'third')
  console.log('PASS an automation run at the limit goes on with the next account')
  await send(pinnedChat, 'a second chat follows')
  mark = launches().length
  await runAs(pinnedChat, start(`path:${p2}`, 'nested.txt'))
  const laterWorker = await newChat(mark, p2)
  expect('a worker started meanwhile starts on the account in use', accountOf(laterWorker.chat), 'third')

  // Every account spent: it waits, says so, and goes on with the first one that resets.
  const ownReset = limit('second', 110)
  limit('host', 300)
  reset = limit('third', 75)
  cli(['agent', 'send', `orca_session_id:${pinnedChat}`, 'nowhere to go'])
  expect('with every account spent the chat says it waits', await notes(pinnedChat, 'All saved Claude accounts are out of usage.'), true)
  const waiting = launches(pinnedChat).length
  await quiet(12_000)
  expect('and starts nothing until then', launches(pinnedChat).length - waiting <= 1, true)
  await until(reset)
  const resumed = jsonl(runLog).length
  await waitFor('the chat to go on by itself', () => inputs().length > 0 && accountOf(pinnedChat) === 'third' && !/usageLimit|limited/.test(JSON.stringify(stateOf(pinnedChat).state ?? '')) && JSON.stringify(stateOf(pinnedChat)).includes('"state":"done"') && jsonl(runLog).length >= resumed, 90_000)
  console.log('PASS and goes on with the first account that resets')
  expect('the host never moved for this bot', await selected(), accounts.host)
  // Beside its chats, Orca starts Claude in the bot's home to list commands for a chat at rest.
  const listings = jsonl(launchLog).slice(limitsFrom).filter((e) => e.cwd.includes('/bots/pinned') && !e.chat && e.args.startsWith('-p'))
  must(listings.length > 0, 'no command listing ran, so nothing was checked')
  expect('and no other Claude process of the bot used the host account', listings.filter((e) => accountAt(e.dir) === 'host'), [])
  rmSync(join(dirOf('host'), 'nq-limited-until'))
  await until(ownReset)

  // 8. Signed out, then removed.
  const login = ['.claude.json', '.credentials.json'].map((file) => [join(dirOf('second'), file), readFileSync(join(dirOf('second'), file))])
  const stopAgent = async () => {
    const { pid } = launches(pinnedChat).at(-1)
    if (isAlive(pid)) {
      process.kill(pid, 'SIGKILL')
      await waitFor('the agent to end', () => !isAlive(pid))
    }
  }
  await settled(pinnedChat)
  await send(pinnedChat, 'back on its own')
  expect('with its own account free again', accountOf(pinnedChat), 'second')
  login.forEach(([file]) => rmSync(file))
  await stopAgent()
  await send(pinnedChat, 'while signed out')
  expect('signed out, the bot goes on with the next account', [accountOf(pinnedChat), await selected()], ['third', accounts.host])
  expect('and its chat says why', await notes(pinnedChat, "second@example.test isn't signed in. Switched to third@example.test."), true)
  must(refused(['bot', 'set', '--bot', 'Other', '--claude-account', 'second@example.test']).includes('signed out'), 'a signed-out account was accepted')
  login.forEach(([file, content]) => writeFileSync(file, content))
  await waitFor('the sign-in to be seen', () => !cli(['bot', 'list']).includes('now on'))
  await send(pinnedChat, 'signed in again')
  expect('after signing in again', accountOf(pinnedChat), 'second')
  cli(['account', 'rm', '--agent', 'claude', '--account', 'second@example.test'])
  await stopAgent()
  await send(pinnedChat, 'while its account is removed')
  expect('removed, the bot goes on with the next account', accountOf(pinnedChat), 'third')
  must(cli(['bot', 'list']).includes('removed account'), 'bot list does not say the account was removed')
  await paired('settings.update', { automaticAccountSwitching: false })
  await refusesToStart('its account is removed and switching is off')
  await paired('settings.update', { automaticAccountSwitching: true })

  async function refusesToStart(why) {
    const at = launches(pinnedChat)
    if (isAlive(at.at(-1).pid)) {
      process.kill(at.at(-1).pid, 'SIGKILL')
      await waitFor('the agent to end', () => !isAlive(at.at(-1).pid))
    }
    const sent = spawnCli(['agent', 'send', `orca_session_id:${pinnedChat}`, `while ${why}`])
    await waitFor(`the refusal while ${why}`, () => read(pinnedChat).includes('own Claude account is signed out or was removed'), 15_000).catch((error) => {
      throw new Error(`${error.message}: ${sent.stdout}${sent.stderr}\n${read(pinnedChat)}`)
    })
    await quiet(8000)
    expect(`while ${why} nothing starts, on any account, and nothing retries in a loop`, launches(pinnedChat).length, at.length)
    const output = await runAs(otherChat, 'echo other bot works')
    expect(`while ${why} the other bot works`, [output, accountOf(otherChat)], ['other bot works\n', 'host'])
  }

  // 9. This computer's own sign-in, then back to following the host.
  setAccount('system')
  await send(pinnedChat, 'on the system sign-in')
  expect('the system sign-in', accountOf(pinnedChat), 'system')
  setAccount('none')
  await send(pinnedChat, 'following the host')
  expect('after a reset it follows the host', accountOf(pinnedChat), 'host')
  // A bot without an account of its own still moves the host, so the checks above mean something.
  limit('host', 60)
  cli(['agent', 'send', `orca_session_id:${otherChat}`, 'a limit on the host account'])
  await waitFor('automatic switching to move the host', async () => (await selected()) !== accounts.host, 90_000)
  console.log("PASS a limit of a bot that follows the host does move the host")
  must(!cli(['bot', 'list']).includes('Claude account:'), 'bot list still shows an account')
}

function noticesOf(chat) {
  const db = new DatabaseSync(join(profile, 'agent-session-domain.db'), { readOnly: true })
  try {
    return db.prepare("SELECT payload_json FROM journal_items WHERE session_id = ? AND item_id LIKE 'orca:%'").all(chat).map((row) => JSON.parse(row.payload_json).body?.text ?? '')
  } finally {
    db.close()
  }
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
