// `send --file` into a chat made for the mail, and from a plugin that reads no replies to a bot on a
// paired server: the sender's own Orca uploads its files there, and the bot gets images as images.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ORCHESTRATION_CONTRACT_VERSION,
  ORCHESTRATION_PEER_MAIL_FILES_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_MAIL_NEW_CHAT_FILES_RUNTIME_CAPABILITY
} from '../../../shared/orchestration/orchestration-runtime-capabilities'
import type { RuntimeRpcResponse } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES } from '../../../shared/remote-runtime/protocol/electron-remote-runtime-client-capabilities'
import { remoteRuntimeClientCapabilities } from '../../../shared/remote-runtime/remote-runtime-client-capabilities'
import { journalDomainDatabasePath } from '../../native-chat/agent-session-journal/database/journal-host-database'
import { getAgentSessionAttachmentStore } from '../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  readInboxReply,
  type InboxReplyMessage
} from '../../runtime/orchestration/db/messages/inbox-reply-read'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import type { OrchestrationEnvironmentTransport } from '../../runtime/orchestration/federation/environment-transport'
import { formatMessageBanner } from '../../runtime/orchestration/mailbox/formatting/message-formatting'
import { botItemMailImageBlocks } from '../../runtime/orchestration/mailbox/structured-mail/bot-item-mail-images'
import { RpcDispatcher } from '../../runtime/rpc/dispatcher'
import { DEFAULT_RPC_DISPATCH_CONFIG } from '../../runtime/rpc/methods/eager-rpc-method-registry'
import { tellSender } from '../../runtime/rpc/methods/orchestration/messaging/bot-request-sender-notice'
import Database from '../../sqlite/sync-database'
import { bot } from './home-worker-start.test-support'
import { O, rig, settleTeammateRig, stubUserData } from './teammate-tabs.test-support'

type Reply = {
  ok: boolean
  result?: { message: { id: string } }
  error?: { code: string; message: string }
}

describe('files sent with mail that opens a new chat, or to a paired server', () => {
  let r: Awaited<ReturnType<typeof rig>>
  let dir: string
  let shot: string
  let notes: string
  let home: OrcaRuntimeService
  let homeDb: OrchestrationDb
  let capabilities: (all: string[]) => string[]
  let methodsCalled: string[]
  /** The server does the work, and its answer is lost on the way. */
  let loseAnswer: boolean
  let requests = 0

  beforeEach(async () => {
    r = await rig()
    stubUserData()
    vi.spyOn(r.runtime.parts.bots.records, 'enabled').mockReturnValue(true)
    dir = mkdtempSync(join(tmpdir(), 'orca-mail-files-'))
    shot = join(dir, 'shot.png')
    notes = join(dir, 'notes.txt')
    writeFileSync(shot, 'png bytes')
    writeFileSync(notes, 'some notes')
    capabilities = (all) => all
    methodsCalled = []
    loseAnswer = false
    const onServer = new RpcDispatcher({ runtime: r.runtime, ...DEFAULT_RPC_DISPATCH_CONFIG })
    const transport: OrchestrationEnvironmentTransport = {
      resolve: () => ({
        environmentId: 'env_b',
        name: 'devB',
        peerFingerprint: 'fingerprint_b',
        homePeerFingerprint: 'fingerprint_a'
      }),
      hasEnvironment: () => true,
      call: async (_selector, method, params) => {
        methodsCalled.push(method)
        if (method === 'status.get') {
          const status = r.runtime.parts.host.getStatus()
          return {
            id: 'status',
            ok: true,
            result: { ...status, capabilities: capabilities(status.capabilities ?? []) },
            _meta: { runtimeId: r.runtime.parts.host.getRuntimeId() }
          }
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the dispatcher answers with this envelope.
        const answer = (await onServer.dispatch(
          {
            id: `from_home_${method}`,
            authToken: 'device-token',
            method,
            params,
            orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION
          },
          {
            authenticatedCallerFingerprint: 'fingerprint_a',
            pairedDeviceId: 'owner-desk',
            connectionId: 'socket-home',
            clientKind: 'runtime',
            clientCapabilities: remoteRuntimeClientCapabilities(
              ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES
            )
          }
        )) as RuntimeRpcResponse<unknown>
        if (method === 'orchestration.peerMailDeliver' && loseAnswer) {
          loseAnswer = false
          throw new Error('connection lost')
        }
        return answer
      }
    }
    homeDb = new OrchestrationDb(join(dir, 'home.db'))
    home = new OrcaRuntimeService(null, undefined, { orchestrationEnvironmentTransport: transport })
    vi.spyOn(home.parts.host, 'readMachineName').mockReturnValue('Desk')
    vi.spyOn(home.parts.records, 'getLiveTerminalPaneKey').mockReturnValue(null)
    home.parts.crew.setOrchestrationDb(homeDb)
  })

  afterEach(async () => {
    home.parts.orchestration.stopOrchestrationFederationRelay()
    homeDb.close()
    rmSync(dir, { recursive: true, force: true })
    await settleTeammateRig()
  })

  async function send(
    runtime: OrcaRuntimeService,
    params: Record<string, unknown> & { request?: string },
    method = 'orchestration.send'
  ): Promise<Reply> {
    requests += 1
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the tests read only these envelope fields.
    return (await new RpcDispatcher({ runtime, ...DEFAULT_RPC_DISPATCH_CONFIG }).dispatch({
      id: `${method}_${requests}`,
      authToken: 'local',
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationRequestId: `request_${params.request ?? requests}`,
      method,
      params: Object.fromEntries(Object.entries(params).filter(([key]) => key !== 'request'))
    })) as Reply
  }

  const mail = (extra: Record<string, unknown>) => ({
    from: 'plugin:board',
    to: `bot:${bot(r).name}`,
    type: 'handoff',
    subject: 'Look at this',
    body: 'What is wrong here?',
    files: [shot, notes],
    ...extra
  })
  const toServer = (extra: Record<string, unknown>) => mail({ on: 'devB', noReply: true, ...extra })

  /** Mail stored for any of the bot's chats. */
  const stored = (): InboxReplyMessage[] =>
    readInboxReply(r.runtime.parts.orchestration.getOrchestrationDb(), {
      limit: 50
    }).messages.filter((message) => message.subject === 'Look at this')

  function claims(): string[] {
    const db = new Database(
      journalDomainDatabasePath(dirname(getAgentSessionAttachmentStore()!.rootDir)),
      {
        readonly: true
      }
    )
    try {
      return db
        .prepare('SELECT session_id FROM agent_session_attachment_claims')
        .all()
        .map((row) => String(Object(row).session_id))
    } finally {
      db.close()
    }
  }

  /** The one message arrived whole: image as an image, the other file by path, both the chat's. */
  function expectWhole(chat: string): InboxReplyMessage {
    const [message, ...more] = stored()
    expect(more).toEqual([])
    expect(message!.to_handle).toBe(`orca_session_id:${chat}`)
    const storeRoot = getAgentSessionAttachmentStore()!.rootDir
    expect(botItemMailImageBlocks(message!)).toEqual([
      { type: 'image-ref', path: expect.stringMatching(new RegExp(`^${storeRoot}.*shot\\.png$`)) }
    ])
    expect(message!.body).toMatch(/^What is wrong here\?\n\n@.*notes\.txt$/)
    expect(claims()).toEqual([chat, chat])
    return message!
  }

  it('sends files with --chat new into the chat it starts', async () => {
    const before = await r.hostChats()

    expect(await send(r.runtime, mail({ chat: 'new' }))).toMatchObject({ ok: true })

    const chat = (await r.hostChats()).find((id) => !before.includes(id))
    expectWhole(chat!)
  })

  it('leaves no message, chat tab or claimed file when storing the mail fails', async () => {
    const before = await r.hostChats()
    vi.spyOn(
      r.runtime.parts.orchestration.getOrchestrationDb().botRequests,
      'admitReservedBotRequest'
    ).mockImplementation(() => {
      expect(claims()).toHaveLength(2)
      throw new Error('disk full')
    })

    expect(await send(r.runtime, mail({ chat: 'new' }))).toMatchObject({ ok: false })

    expect(stored()).toEqual([])
    expect(claims()).toEqual([])
    expect(await r.hostChats()).toEqual(before)
  })

  it('carries them from a sender with no terminal to a new chat on a paired server, once', async () => {
    const before = await r.hostChats()
    const params = { ...toServer({ chat: 'new' }), request: 'same' }

    loseAnswer = true
    expect(await send(home, params)).toMatchObject({ ok: false })
    const again = await send(home, params)
    expect(again, JSON.stringify(again)).toMatchObject({ ok: true })
    expect(await send(home, params)).toMatchObject({
      ok: true,
      result: { message: again.result!.message }
    })

    const opened = (await r.hostChats()).filter((id) => !before.includes(id))
    expect(opened).toHaveLength(1)
    const message = expectWhole(opened[0]!)
    expect(message.id).toBe(again.result!.message.id)
    // The bot is offered no reply, one it writes is refused, and its turn's end queues no notice.
    expect(message.from_handle).toBe('plugin:board on Desk')
    expect(formatMessageBanner(message)).not.toContain('orchestration reply')
    expect(
      await send(r.runtime, { id: message.id, body: 'Done' }, 'orchestration.reply')
    ).toMatchObject({ ok: false, error: { message: expect.stringContaining('reads no replies') } })
    const db = r.runtime.parts.orchestration.getOrchestrationDb()
    expect(tellSender(r.runtime, db, message, 'unanswered', 'ended')).toBe(true)
    expect(db.botRequestOutcomes.getBotRequestOutcome(message.id)).not.toBeNull()
    expect(db.peerMail.listPeerConversationIdsWithPendingReplies('fingerprint_a')).toEqual([])
  })

  it("carries them to an item's chat there, and gives them back when that bot refuses", async () => {
    const items = r.runtime.parts.bots.botItems.store()
    const { uid } = await items.add(
      {
        ownerBotId: bot(r).id,
        chatId: O,
        source: { kind: 'chat', title: null },
        title: 'Fix the page',
        status: 'working',
        links: []
      },
      { kind: 'bot', botId: bot(r).id, chatId: O }
    )
    const admit = vi.spyOn(
      r.runtime.parts.orchestration.getOrchestrationDb().botRequests,
      'admitBotRequest'
    )
    admit.mockImplementationOnce(() => {
      expect(claims()).toHaveLength(2)
      throw new Error('disk full')
    })

    expect(await send(home, toServer({ item: uid }))).toMatchObject({ ok: false })
    expect(stored()).toEqual([])
    expect(claims()).toEqual([])

    const again = await send(home, toServer({ item: uid }))
    expect(again, JSON.stringify(again)).toMatchObject({ ok: true })
    expectWhole(stored()[0]!.to_handle.slice('orca_session_id:'.length))
    r.runtime.parts.bots.botItems.dispose()
  })

  it.each([
    ['a new chat', { chat: 'new' }, ORCHESTRATION_PEER_MAIL_NEW_CHAT_FILES_RUNTIME_CAPABILITY],
    [
      'an item, from an agent',
      { item: '1', noReply: undefined, from: 'term_a' },
      ORCHESTRATION_PEER_MAIL_FILES_RUNTIME_CAPABILITY
    ],
    [
      'no files but no replies',
      { files: undefined },
      ORCHESTRATION_PEER_MAIL_NEW_CHAT_FILES_RUNTIME_CAPABILITY
    ]
  ])('refuses a server too old for %s, sending no text', async (_name, extra, missing) => {
    capabilities = (all) => all.filter((capability) => capability !== missing)
    if ('from' in extra) {
      vi.spyOn(home.parts.records, 'getLiveTerminalPaneKey').mockReturnValue('tab_a:pane')
    }

    expect(await send(home, toServer(extra))).toMatchObject({
      ok: false,
      error: { code: 'server_mail_unsupported', message: expect.stringContaining('Update Orca') }
    })
    expect(methodsCalled).toEqual(['status.get'])
    expect(stored()).toEqual([])
  })

  it.each([
    ['without --no-reply', { noReply: undefined }, 'needs a terminal or chat agent'],
    ['for a question', { type: 'question' }, 'waits for an answer'],
    ['without a name', { from: undefined }, '--from <name>'],
    ['from this computer to itself', { on: undefined }, '--on <server>']
  ])('refuses a sender with no terminal %s', async (_name, extra, reason) => {
    expect(await send(home, toServer({ chat: 'new', ...extra }))).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining(reason) }
    })
    expect(methodsCalled).not.toContain('agentSessionAttachment.uploadStart')
  })
})
